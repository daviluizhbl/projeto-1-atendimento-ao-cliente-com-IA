import type { TenantDb } from "@/server/platform/db";

// O banco da demonstração: tabelas na memória do navegador, com as consultas do Prisma que a
// conversa usa. É o que permite rodar o código do produto sem servidor. Trava aqui não tem o
// que fazer, porque nada acontece ao mesmo tempo: uma transação espera a outra terminar.

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;
type Order = Record<string, unknown>;

interface Query {
  where?: Where;
  select?: Record<string, unknown>;
  include?: Record<string, unknown>;
  orderBy?: Order | Order[];
  take?: number;
}

const TABLES = [
  ...["tenant", "tenantSettings", "aiSettings", "readyAnswer", "businessHour", "businessClosure"],
  ...["professional", "professionalShift", "professionalBreak", "professionalService", "service"],
  ...["timeBlock", "customer", "appointment", "reminderRule", "reminder", "waitlistEntry"],
  ...["waitlistOffer", "messagingChannel", "conversation", "message", "aiRun", "auditLog"],
  ...["outboxEvent", "idempotencyKey", "dailyMessages"],
] as const;
export type TableName = (typeof TABLES)[number];

interface Relation {
  table: TableName;
  key: string;
  /** Verdadeiro se a chave está na outra tabela, e então são várias linhas. */
  isMany: boolean;
}

const one = (table: TableName, key: string): Relation => ({ table, key, isMany: false });
const many = (table: TableName, key: string): Relation => ({ table, key, isMany: true });
const tenant = one("tenant", "tenantId");
const customer = one("customer", "customerId");
const professional = one("professional", "professionalId");
const service = one("service", "serviceId");

/** Só o que o código da conversa percorre. */
const RELATIONS: Partial<Record<TableName, Record<string, Relation>>> = {
  tenantSettings: { tenant },
  aiSettings: { tenant },
  professionalService: { professional, service },
  service: { professionals: many("professionalService", "serviceId") },
  appointment: { tenant, customer, professional, service },
  reminder: { appointment: one("appointment", "appointmentId") },
  waitlistEntry: { tenant, customer, service, offers: many("waitlistOffer", "entryId") },
  waitlistOffer: { tenant, entry: one("waitlistEntry", "entryId"), professional },
  conversation: { tenant, customer },
  message: { conversation: one("conversation", "conversationId") },
};

const relationOf = (table: TableName, field: string): Relation | undefined =>
  RELATIONS[table]?.[field];

/** O que o schema preenche sozinho em cada linha nova. */
const DEFAULTS: Partial<Record<TableName, Row>> = {
  customer: { name: null, phone: null, whatsappUserId: null, optedOutAt: null, anonymizedAt: null },
  service: {
    ...{ description: null, bufferBeforeMinutes: 0, bufferAfterMinutes: 0 },
    ...{ minAdvanceMinutes: 60, maxAdvanceDays: 60, active: true },
  },
  professional: { active: true },
  appointment: { rescheduledFromId: null },
  reminderRule: { active: true, asksForConfirmation: false },
  reminder: { status: "scheduled", sentAt: null },
  messagingChannel: { active: true },
  waitlistEntry: { status: "waiting", professionalId: null },
  waitlistOffer: { status: "pending", notifiedAt: null },
  conversation: {
    ...{ status: "automated", category: null, priority: "media", assignedToId: null, state: {} },
    ...{ stateExpiresAt: null, consecutiveMisses: 0 },
  },
  message: {
    ...{ authorId: null, externalId: null, quotedId: null, sentAt: null, handledAt: null },
    ...{ errorCode: null },
  },
  outboxEvent: {
    ...{ status: "pending", attempts: 0, lastError: null, orderingKey: null, sentAt: null },
    ...{ countedOn: null, processedAt: null, dismissedAt: null, correlationId: null },
  },
  dailyMessages: { sent: 0, codes: 0 },
};

/** As chaves únicas que o código usa para não gravar duas vezes. Nulo não conta. */
const UNIQUE: Partial<Record<TableName, ((row: Row) => unknown[] | null)[]>> = {
  customer: [({ phone }) => (phone ? ["phone", phone] : null)],
  conversation: [
    ({ status, channelId, customerId }) => (status === "closed" ? null : [channelId, customerId]),
  ],
  message: [({ externalId }) => (externalId ? [externalId] : null)],
  outboxEvent: [({ dedupeKey }) => [dedupeKey]],
  idempotencyKey: [({ scope, key }) => [scope, key]],
  dailyMessages: [({ day }) => [(day as Date).getTime()]],
  reminder: [({ appointmentId, minutesBefore }) => [appointmentId, minutesBefore]],
};

/** Um erro como os do Postgres: é pelo código que o produto os reconhece. */
class DatabaseError extends Error {
  override readonly name = "DatabaseError";
  constructor(readonly originalCode: string) {
    super(`O banco recusou a gravação (${originalCode}).`);
  }
}
const UNIQUE_VIOLATION = "23505";
const EXCLUSION_VIOLATION = "23P01";

/** Os que ocupam horário, como na constraint appointments_no_double_booking. */
const OCCUPYING = ["pending_confirmation", "confirmed", "completed"];

/** Melhor falhar no teste que responder errado na página. */
const unknown = (what: string): Error => new Error(`A demonstração não conhece ${what}.`);

const isPlainObject = (value: unknown): value is Row =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/** Datas se comparam pelo instante, e o que falta na linha é nulo. */
const comparable = (value: unknown): unknown =>
  value instanceof Date ? value.getTime() : (value ?? null);

export class MemoryDb {
  private tables = new Map<TableName, Row[]>();
  private sequence = 0;
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly clock: () => Date) {}

  /** Uma transação por vez. Se `work` lançar, tudo volta a ser como era. */
  transaction<T>(work: (db: TenantDb) => Promise<T>): Promise<T> {
    const run = this.last.then(async () => {
      // As listas nunca mudam no lugar: basta lembrar quais eram.
      const before = new Map(this.tables);
      try {
        return await work(this.client);
      } catch (error) {
        this.tables = before;
        throw error;
      }
    });
    this.last = run.catch(() => {});
    return run;
  }

  /** As linhas de uma tabela, para a página mostrar. */
  rows(table: TableName): readonly Row[] {
    return this.tables.get(table) ?? [];
  }

  insert(table: TableName, data: Row): Row {
    const row = {
      id: this.newId(),
      createdAt: this.clock(),
      ...DEFAULTS[table],
      ...(table === "outboxEvent" && { availableAt: this.clock(), sequence: this.sequence }),
      ...withoutUndefined(data),
    };
    this.refuseConflict(table, row);
    this.tables.set(table, [...this.rows(table), row]);
    return row;
  }

  private replace(table: TableName, old: Row, data: Row): Row {
    const row = { ...old };
    for (const [field, value] of Object.entries(withoutUndefined(data))) {
      const step = isPlainObject(value) ? (value.increment ?? negative(value.decrement)) : null;
      row[field] = typeof step === "number" ? Number(old[field]) + step : value;
    }
    this.refuseConflict(table, row, old);
    this.tables.set(
      table,
      this.rows(table).map((current) => (current === old ? row : current)),
    );
    return row;
  }

  private refuseConflict(table: TableName, row: Row, old?: Row): void {
    const others = this.rows(table).filter((other) => other !== old);
    for (const keyOf of UNIQUE[table] ?? []) {
      const key = keyOf(row);
      const clashes = (other: Row) => JSON.stringify(keyOf(other)) === JSON.stringify(key);
      if (key && others.some(clashes)) throw new DatabaseError(UNIQUE_VIOLATION);
    }
    if (table !== "appointment" || !OCCUPYING.includes(row.status as string)) return;
    const overlaps = (other: Row) =>
      other.professionalId === row.professionalId &&
      OCCUPYING.includes(other.status as string) &&
      (other.blockedFrom as Date) < (row.blockedUntil as Date) &&
      (row.blockedFrom as Date) < (other.blockedUntil as Date);
    if (others.some(overlaps)) throw new DatabaseError(EXCLUSION_VIOLATION);
  }

  /** Um UUID v7: os criados depois vêm depois, como o produto espera ao ordenar por ID. */
  private newId(): string {
    this.sequence += 1;
    const hex = (value: number, digits: number) => value.toString(16).padStart(digits, "0");
    const time = hex(this.clock().getTime(), 12);
    const count = hex(this.sequence, 12);
    return `${time.slice(0, 8)}-${time.slice(8)}-7000-8000-${count}`;
  }

  // ──────────────────────────────── Consultas ────────────────────────────────

  private related(table: TableName, row: Row, field: string): Row[] | null {
    const relation = relationOf(table, field);
    if (!relation) return null;
    const { table: target, key, isMany } = relation;
    if (isMany) return this.rows(target).filter((other) => other[key] === row.id);
    return this.rows(target).filter(({ id }) => id === row[key]);
  }

  private matches(table: TableName, row: Row, where: Where = {}): boolean {
    return Object.entries(where).every(([field, condition]) => {
      if (condition === undefined) return true;
      if (field === "OR" || field === "AND") {
        const meets = (option: Where) => this.matches(table, row, option);
        const options = [condition as Where | Where[]].flat();
        return field === "OR" ? options.some(meets) : options.every(meets);
      }
      const relation = relationOf(table, field);
      if (relation) {
        const inner = innerOf(relation, condition as Where);
        const others = this.related(table, row, field) ?? [];
        return others.some((other) => this.matches(relation.table, other, inner));
      }
      if (field === "NOT") throw unknown('o filtro "NOT"');
      // `tenantId_id: { tenantId, id }`: o nome só junta os campos.
      if (field.includes("_")) return this.matches(table, row, condition as Where);
      return satisfies(row[field], condition);
    });
  }

  private find(table: TableName, { where, orderBy, take }: Query): Row[] {
    const found = this.rows(table).filter((row) => this.matches(table, row, where));
    const orders = [orderBy ?? []].flat();
    found.sort((a, b) => {
      for (const order of orders) {
        const difference = this.compare(table, a, b, order);
        if (difference !== 0) return difference;
      }
      return 0;
    });
    return found.slice(0, take);
  }

  private compare(table: TableName, a: Row, b: Row, order: Order): number {
    const [[field, direction] = ["", "asc"]] = Object.entries(order);
    const relation = relationOf(table, field);
    if (relation) {
      const [first = {}] = this.related(table, a, field) ?? [];
      const [second = {}] = this.related(table, b, field) ?? [];
      return this.compare(relation.table, first, second, direction as Order);
    }
    if (direction !== "asc" && direction !== "desc") {
      throw unknown(`a ordem ${JSON.stringify(order)}`);
    }
    const [x, y] = [comparable(a[field]), comparable(b[field])];
    if (x === y) return 0;
    // Como no Postgres, nulo é o maior de todos.
    if (x === null || y === null) return (x === null) === (direction === "asc") ? 1 : -1;
    const isBefore =
      typeof x === "string" && typeof y === "string"
        ? x.localeCompare(y, "pt-BR") < 0
        : Number(x) < Number(y);
    return isBefore === (direction === "asc") ? -1 : 1;
  }

  private pick(table: TableName, row: Row, { select, include }: Query): Row {
    const wanted = select ?? { ...Object.fromEntries(Object.keys(row).map((key) => [key, true])) };
    const picked: Row = {};
    for (const [field, value] of Object.entries({ ...wanted, ...include })) {
      if (!value) continue;
      const relation = relationOf(table, field);
      if (!relation) {
        if (value !== true || !(field in row)) throw unknown(`o campo "${field}" em ${table}`);
        picked[field] = row[field];
        continue;
      }
      const query: Query = value === true ? {} : value;
      const others = this.related(table, row, field) ?? [];
      const ids = new Set(others);
      const found = this.find(relation.table, query).filter((other) => ids.has(other));
      const rows = found.map((other) => this.pick(relation.table, other, query));
      picked[field] = relation.isMany ? rows : (rows[0] ?? null);
    }
    return picked;
  }

  // ───────────────────────────── A cara do Prisma ─────────────────────────────

  private modelOf(table: TableName) {
    const findMany = async (query: Query = {}) =>
      this.find(table, query).map((row) => this.pick(table, row, query));
    const findFirst = async (query: Query = {}) => (await findMany({ ...query, take: 1 }))[0];
    const findOrThrow = async (query: Query) => {
      const row = await findFirst(query);
      if (!row) throw new Error(`Nada em ${table} para esta consulta.`);
      return row;
    };
    const createEach = (data: Row | Row[], skipDuplicates = false): Row[] =>
      [data].flat().flatMap((item) => {
        try {
          return [this.insert(table, item)];
        } catch (error) {
          const isRepeated =
            error instanceof DatabaseError && error.originalCode === UNIQUE_VIOLATION;
          if (skipDuplicates && isRepeated) return [];
          throw error;
        }
      });
    const updateEach = ({ where, data }: { where: Where; data: Row }): Row[] =>
      this.find(table, { where }).map((row) => this.replace(table, row, data));

    return {
      findMany,
      findFirst: async (query?: Query) => (await findFirst(query)) ?? null,
      findUnique: async (query: Query) => (await findFirst(query)) ?? null,
      findFirstOrThrow: findOrThrow,
      findUniqueOrThrow: findOrThrow,
      count: async ({ where }: Query = {}) => this.find(table, { where }).length,
      create: async ({ data, ...query }: Query & { data: Row }) =>
        this.pick(table, this.insert(table, data), query),
      createMany: async ({ data, skipDuplicates }: BatchOf<Row>) => ({
        count: createEach(data, skipDuplicates).length,
      }),
      createManyAndReturn: async ({ data, skipDuplicates, ...query }: Query & BatchOf<Row>) =>
        createEach(data, skipDuplicates).map((row) => this.pick(table, row, query)),
      update: async ({ where, data, ...query }: Query & { where: Where; data: Row }) => {
        const [row] = updateEach({ where, data });
        if (!row) throw new Error(`Nada em ${table} para atualizar.`);
        return this.pick(table, row, query);
      },
      updateMany: async (change: { where: Where; data: Row }) => ({
        count: updateEach(change).length,
      }),
      updateManyAndReturn: async (change: { where: Where; data: Row }) =>
        updateEach(change).map((row) => ({ ...row })),
      upsert: async ({ where, create, update }: { where: Where; create: Row; update: Row }) => {
        const [row] = updateEach({ where, data: update });
        return { ...(row ?? this.insert(table, create)) };
      },
      deleteMany: async ({ where }: Query) => {
        const gone = new Set(this.find(table, { where }));
        this.tables.set(
          table,
          this.rows(table).filter((row) => !gone.has(row)),
        );
        return { count: gone.size };
      },
    };
  }

  /** As consultas que o produto escreve em SQL. */
  private query = async (parts: TemplateStringsArray): Promise<Row[]> => {
    const sql = parts.join("?");
    const [, table = ""] = /\bFROM (\w+)/.exec(sql) ?? [];
    switch (table) {
      // Um aviso que está saindo agora: aqui os eventos são processados um por vez.
      case "outbox_events":
        return [];
      case "conversations":
        return this.rows("conversation").filter(({ status }) => status !== "closed");
      case "customers":
        return this.rows("customer").filter(isVisitor);
      // Quem espera um horário entra pela página pública ou pelo painel: aqui não há ninguém.
      case "waitlist_entries":
        return [];
      default:
        throw unknown(`esta consulta: ${sql}`);
    }
  };

  /** Só travas, que aqui não têm o que segurar. */
  private execute = async (parts: TemplateStringsArray): Promise<number> => {
    const sql = parts.join("?");
    if (!/\bFOR (?:UPDATE|KEY SHARE)\s*$|\block_agendas\(/.test(sql)) {
      throw unknown(`esta gravação: ${sql}`);
    }
    return 0;
  };

  /** O que o código da conversa enxerga como `db`. */
  private readonly client = new Proxy(
    {
      $queryRaw: this.query,
      $executeRaw: this.execute,
    } as Record<string, unknown>,
    {
      get: (target, name) => {
        const table = TABLES.find((each) => each === name);
        if (table) target[table] ??= this.modelOf(table);
        return target[name as string];
      },
    },
  ) as unknown as TenantDb;
}

interface BatchOf<T> {
  data: T | T[];
  skipDuplicates?: boolean;
}

/** Quem está na página é o único cliente que escreve: as travas são sempre dele. */
export const VISITOR_PHONE = "+5511900000099";
const isVisitor = ({ phone }: Row): boolean => phone === VISITOR_PHONE;

/** De uma relação com várias linhas, só se sabe perguntar se alguma serve. */
function innerOf({ isMany }: Relation, wanted: Where): Where {
  if (!isMany) return wanted;
  const other = Object.keys(wanted).find((quantifier) => quantifier !== "some");
  if (other || !wanted.some) throw unknown(`o filtro "${other ?? "vazio"}"`);
  return wanted.some as Where;
}

const negative = (value: unknown): unknown => (typeof value === "number" ? -value : undefined);

const withoutUndefined = (data: Row): Row =>
  Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));

type Comparison = (value: number, operand: number) => boolean;
const COMPARISONS: Record<string, Comparison> = {
  gt: (value, operand) => value > operand,
  gte: (value, operand) => value >= operand,
  lt: (value, operand) => value < operand,
  lte: (value, operand) => value <= operand,
};

/** `{ gt: x }`, `{ in: [...] }`, `{ not: x }` ou o próprio valor. Nulo não passa em comparação. */
function satisfies(stored: unknown, condition: unknown): boolean {
  const value = comparable(stored);
  if (!isPlainObject(condition)) return value === comparable(condition);
  return Object.entries(condition).every(([operator, operand]) => {
    if (operand === undefined) return true;
    if (operator === "not") {
      return operand === null ? value !== null : value !== null && value !== comparable(operand);
    }
    if (operator === "in" || operator === "notIn") {
      const isListed = (operand as unknown[]).map(comparable).includes(value);
      return value !== null && isListed === (operator === "in");
    }
    const compare = COMPARISONS[operator];
    if (!compare) throw unknown(`o filtro "${operator}"`);
    return value !== null && compare(value as number, comparable(operand) as number);
  });
}
