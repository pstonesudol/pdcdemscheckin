import { FormEvent, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, normalizeAddress } from "./api";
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

type SettingsForm = {
  title: string;
  subtitle: string;
} & Record<SocialField, string>;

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

export function SiteSettingsPanel() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SettingsForm>(EMPTY_FORM);

  const settings = useQuery({
    queryKey: ["site-settings"],
    queryFn: () => api<SiteSettings>("/api/v1/admin/site-settings"),
  });

  useEffect(() => {
    if (settings.data) setForm(formFromSettings(settings.data));
  }, [settings.data]);

  const save = useMutation({
    mutationFn: (body: SiteSettings) =>
      api<SiteSettings>("/api/v1/admin/site-settings", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    onSuccess(data, body) {
      queryClient.invalidateQueries({ queryKey: ["site-settings"] });
      setForm(formFromSettings(data ?? body));
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate({
      title: form.title.trim(),
      subtitle: form.subtitle.trim(),
      facebook: normalizedAddress(form.facebook),
      instagram: normalizedAddress(form.instagram),
      tiktok: normalizedAddress(form.tiktok),
      threads: normalizedAddress(form.threads),
      x: normalizedAddress(form.x),
      bluesky: normalizedAddress(form.bluesky),
      website: normalizedAddress(form.website),
    });
  };

  const updateField = (key: keyof SettingsForm, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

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
                {save.error.message}
              </div>
            )}
            <Button busy={save.isPending}>Save settings</Button>
          </form>
        </section>
      )}
    </main>
  );
}
