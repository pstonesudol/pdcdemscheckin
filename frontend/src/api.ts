export type MeetingStatus = "draft" | "open" | "closed";

export interface SocialLink {
  platform: string;
  url: string;
}

export interface MeetingLink {
  id: string;
  title: string;
  subtitle: string | null;
  url: string;
  icon: string;
}

export interface LinksPage {
  title: string;
  subtitle: string;
  social_links: SocialLink[];
  links: MeetingLink[];
}

export interface SiteSettings {
  title: string;
  subtitle: string;
  facebook: string | null;
  instagram: string | null;
  tiktok: string | null;
  threads: string | null;
  x: string | null;
  bluesky: string | null;
  website: string | null;
}

export interface AdminMeetingLink extends MeetingLink {
  meeting_id: string;
  position: number;
  hidden: boolean;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface LookupResult {
  found: boolean;
  first_name?: string;
  last_name?: string;
  email?: string;
  phone?: string | null;
  committee_person?: boolean;
  already_checked_in?: boolean;
  links_page?: LinksPage | null;
  links_code?: string | null;
}

export interface CheckinResult {
  checked_in: boolean;
  created: boolean;
  first_name: string;
  committee_person: boolean;
  links_page?: LinksPage | null;
  links_code?: string | null;
}

export interface PublicConfig {
  environment: "development" | "staging" | "production";
}

export interface Meeting {
  id: string;
  title: string;
  starts_at: string;
  location: string | null;
  attendee_message: string | null;
  status: MeetingStatus;
  public_token?: string;
  checkin_count?: number;
  links_title?: string | null;
  links_subtitle?: string | null;
}

export interface CopySource extends Meeting {
  link_count: number;
}

export interface Profile {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  committee_person: boolean;
  consented_at: string;
  created_at: string;
  meeting_count?: number;
  last_meeting_at?: string | null;
}

export interface Checkin {
  id: string;
  checked_in_at: string;
  source: "self" | "admin";
  anonymized_name: string | null;
  profile: Profile | null;
}

export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

let csrfToken: string | null = null;

export function setCsrfToken(value: string | null): void {
  csrfToken = value;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers);
  if (options.body) headers.set("Content-Type", "application/json");
  if (!["GET", "HEAD", "OPTIONS"].includes(method) && csrfToken) {
    headers.set("X-CSRF-Token", csrfToken);
  }
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers,
  });
  const contentType = response.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json") ? await response.json() : null;
  if (!response.ok) {
    throw new ApiError(response.status, body?.message ?? "Something went wrong", body?.details);
  }
  return body as T;
}

export function formatMeetingDate(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "America/New_York",
  }).format(new Date(value));
}

const ADDRESS_SCHEME = /^([a-z][a-z0-9+.-]*):(.*)$/i;

export function normalizeAddress(value: string): string {
  const trimmed = value.trim();
  const match = trimmed.match(ADDRESS_SCHEME);
  if (match) {
    const [, scheme, rest] = match;
    const isHostWithPort =
      /^\d+(?:[/?#]|$)/.test(rest) &&
      (scheme.includes(".") || scheme.toLowerCase() === "localhost");
    if (!isHostWithPort) return trimmed;
  }
  return `https://${trimmed}`;
}
