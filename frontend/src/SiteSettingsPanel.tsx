import { FormEvent, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, api, normalizeAddress } from "./api";
import type { SiteSettings } from "./api";
import { Button, Field } from "./components";

const SOCIAL_FIELDS = [
  { key: "facebook", label: "Facebook" },
  { key: "instagram", label: "Instagram" },
  { key: "tiktok", label: "TikTok" },
  { key: "threads", label: "Threads" },
  { key: "x", label: "X" },
  { key: "bluesky", label: "Bluesky" },
  { key: "website", label: "Website" },
] as const;

type SocialField = (typeof SOCIAL_FIELDS)[number]["key"];

const FIELD_LABELS: Record<string, string> = {
  title: "Default title",
  subtitle: "Default subtitle",
  ...Object.fromEntries(SOCIAL_FIELDS.map(({ key, label }) => [key, label])),
};

type SettingsForm = {
  title: string;
  subtitle: string;
} & Record<SocialField, string>;

type SaveVariables = {
  body: SiteSettings;
  revision: number;
};

const EMPTY_FORM: SettingsForm = {
  title: "",
  subtitle: "",
  facebook: "",
  instagram: "",
  tiktok: "",
  threads: "",
  x: "",
  bluesky: "",
  website: "",
};

function formFromSettings(settings: SiteSettings): SettingsForm {
  return {
    title: settings.title ?? "",
    subtitle: settings.subtitle ?? "",
    facebook: settings.facebook ?? "",
    instagram: settings.instagram ?? "",
    tiktok: settings.tiktok ?? "",
    threads: settings.threads ?? "",
    x: settings.x ?? "",
    bluesky: settings.bluesky ?? "",
    website: settings.website ?? "",
  };
}

function normalizedAddress(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? normalizeAddress(trimmed) : null;
}

function fieldLabel(location: unknown): string | null {
  if (!Array.isArray(location)) return null;
  const key = [...location].reverse().find((part) => typeof part === "string");
  if (typeof key !== "string") return null;
  return FIELD_LABELS[key] ?? key;
}

function validationMessages(error: Error): string[] {
  if (!(error instanceof ApiError) || !Array.isArray(error.details)) return [];
  return error.details.flatMap((detail) => {
    if (!detail || typeof detail !== "object") return [];
    const { loc, msg } = detail as { loc?: unknown; msg?: unknown };
    if (typeof msg !== "string") return [];
    const message = msg.replace(/^Value error,\s*/i, "");
    const label = fieldLabel(loc);
    return [label ? `${label}: ${message}` : message];
  });
}

export function SiteSettingsPanel() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SettingsForm>(EMPTY_FORM);
  const initialized = useRef(false);
  const dirty = useRef(false);
  const revision = useRef(0);

  const settings = useQuery({
    queryKey: ["site-settings"],
    queryFn: () => api<SiteSettings>("/api/v1/admin/site-settings"),
  });

  useEffect(() => {
    if (!settings.data) return;
    if (!initialized.current) {
      initialized.current = true;
      if (!dirty.current) setForm(formFromSettings(settings.data));
      return;
    }
    if (!dirty.current) setForm(formFromSettings(settings.data));
  }, [settings.data]);

  const save = useMutation({
    mutationFn: ({ body }: SaveVariables) =>
      api<SiteSettings>("/api/v1/admin/site-settings", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    onSuccess(data, { body, revision: submittedRevision }) {
      queryClient.invalidateQueries({ queryKey: ["site-settings"] });
      if (revision.current !== submittedRevision) return;
      dirty.current = false;
      setForm(formFromSettings(data ?? body));
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate({
      revision: revision.current,
      body: {
        title: form.title.trim(),
        subtitle: form.subtitle.trim(),
        facebook: normalizedAddress(form.facebook),
        instagram: normalizedAddress(form.instagram),
        tiktok: normalizedAddress(form.tiktok),
        threads: normalizedAddress(form.threads),
        x: normalizedAddress(form.x),
        bluesky: normalizedAddress(form.bluesky),
        website: normalizedAddress(form.website),
      },
    });
  };

  const updateField = (key: keyof SettingsForm, value: string) => {
    dirty.current = true;
    revision.current += 1;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const saveMessages = save.isError ? validationMessages(save.error) : [];

  return (
    <main className="admin-content">
      <div className="page-title">
        <span className="eyebrow">Public links</span>
        <h1>Social settings</h1>
        <p>Set the default links page heading and the social accounts shown to visitors.</p>
      </div>
      {settings.isLoading ? (
        <section className="panel">
          <p className="panel-note">Loading settings…</p>
        </section>
      ) : settings.isError ? (
        <section className="panel">
          <div className="form-error" role="alert">
            {settings.error.message}
          </div>
        </section>
      ) : (
        <section className="panel">
          <form className="modal-form" onSubmit={handleSubmit}>
            <Field
              label="Default title"
              name="title"
              value={form.title}
              onChange={(event) => updateField("title", event.target.value)}
              maxLength={80}
            />
            <Field
              label="Default subtitle"
              name="subtitle"
              value={form.subtitle}
              onChange={(event) => updateField("subtitle", event.target.value)}
              maxLength={160}
            />
            {SOCIAL_FIELDS.map(({ key, label }) => (
              <Field
                key={key}
                label={label}
                name={key}
                type="text"
                value={form[key]}
                onChange={(event) => updateField(key, event.target.value)}
                placeholder="https://example.com"
                maxLength={2048}
              />
            ))}
            {save.isError && (
              <div className="form-error" role="alert">
                {saveMessages.length > 0 ? (
                  saveMessages.map((message, index) => (
                    <p key={`${index}-${message}`}>{message}</p>
                  ))
                ) : (
                  <p>{save.error.message}</p>
                )}
              </div>
            )}
            <Button busy={save.isPending}>Save settings</Button>
          </form>
        </section>
      )}
    </main>
  );
}
