import type { CollectionJob } from './collector/scheduler.ts';

export interface D1Result {
  success: boolean;
  results?: unknown[];
  /** Deliberately opaque: D1's `changes` count includes rows written by triggers, so read it only through `changed()` in audit.ts. */
  meta?: object;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
  exec(query: string): Promise<unknown>;
}

export interface AssetFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  DB: D1Database;
  /** Manual refreshes, queued by the API and run by the Worker's queue consumer. */
  COLLECTION_QUEUE: Queue<CollectionJob>;
  KERNEL_API_KEY?: string;
  ALERT_EMAIL?: { send(message: { from: string; to: string; subject: string; text: string; html?: string }): Promise<unknown> };
  ALERT_EMAIL_FROM?: string;
  ALERT_EMAIL_TO?: string;
  ASSETS?: AssetFetcher;
  ENVIRONMENT?: string;
  PUBLIC_HOSTNAME?: string;
  AUTH_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  AUTH_EMAIL_FROM?: string;
  AUTH_EMAIL?: { send(message: { from: string; to: string; subject: string; text: string; html?: string }): Promise<unknown> };
  /** Comma-separated admin addresses. Admins manage collection and schedules. */
  ADMIN_EMAILS?: string;
  /** 'open' lets anyone sign up as a member; anything else limits sign-in to ADMIN_EMAILS. */
  SIGNUPS?: string;
  /** `off` turns the public event preview and share links off. Anything else leaves them on. */
  PUBLIC_PREVIEWS?: string;
  /** Storage for the OAuth provider (clients, grants, tokens). Without it, /mcp and the OAuth endpoints are off. */
  OAUTH_KV?: KVNamespace;
  /** Original profile pictures. Without it, uploading is off. */
  AVATARS?: R2Bucket;
  /** Cloudflare Images, which shrinks a picture when it is served. */
  IMAGES?: ImagesBinding;
  COLLECTOR_ENABLED?: string;
  COLLECTOR_VERSION?: string;
}
