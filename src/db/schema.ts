import {
  bigint,
  customType,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
  toDriver(value: Buffer): Buffer {
    return value;
  },
  fromDriver(value: Buffer): Buffer {
    return Buffer.isBuffer(value) ? value : Buffer.from(value);
  },
});

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  uid: text("uid").notNull().unique(),
  email: text("email").notNull(),
  displayName: text("display_name"),
  maxUploadSizeMb: integer("max_upload_size_mb").notNull().default(20),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const hostedFiles = pgTable(
  "hosted_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.uid, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    originalFilename: text("original_filename").notNull(),
    storagePath: text("storage_path").notNull(),
    mimeType: text("mime_type").notNull(),
    fileExtension: text("file_extension").notNull(),
    fileSize: bigint("file_size", { mode: "number" }).notNull(),
    visibility: text("visibility").notNull().default("public"),
    version: integer("version").notNull().default(1),
    viewCount: integer("view_count").notNull().default(0),
    downloadCount: integer("download_count").notNull().default(0),
    qrScanCount: integer("qr_scan_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("hosted_files_user_id_idx").on(table.userId),
    index("hosted_files_visibility_idx").on(table.visibility),
    index("hosted_files_created_at_idx").on(table.createdAt),
    index("hosted_files_mime_type_idx").on(table.mimeType),
  ],
);

export const hostedFileBlobs = pgTable("hosted_file_blobs", {
  fileId: uuid("file_id")
    .primaryKey()
    .references(() => hostedFiles.id, { onDelete: "cascade" }),
  content: bytea("content").notNull(),
  sha256: text("sha256").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const hostedFileEvents = pgTable(
  "hosted_file_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => hostedFiles.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    referrer: text("referrer"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("hosted_file_events_file_id_idx").on(table.fileId),
    index("hosted_file_events_type_idx").on(table.eventType),
    index("hosted_file_events_created_at_idx").on(table.createdAt),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type HostedFileRow = typeof hostedFiles.$inferSelect;
export type HostedFileEventRow = typeof hostedFileEvents.$inferSelect;
