import { FormEvent, ReactNode, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";

import { api, formatMeetingDate, normalizeAddress } from "./api";
import type {
  AdminMeetingLink,
  CopySource,
  LinksPage as LinksPageData,
  Meeting,
} from "./api";
import { Button, Field } from "./components";
import { ICONS, ICON_LABELS, LinksPage } from "./LinksPage";

const MAX_LINKS = 30;
const ICON_NAMES = Object.keys(ICONS);

interface SiteSettings {
  title: string;
  subtitle: string;
}

function PanelModal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal__head">
          <h2>{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function LinkFormModal({
  meetingId,
  link,
  onClose,
  onSaved,
}: {
  meetingId: string;
  link: AdminMeetingLink | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(link?.title ?? "");
  const [subtitle, setSubtitle] = useState(link?.subtitle ?? "");
  const [address, setAddress] = useState(link?.url ?? "");
  const [icon, setIcon] = useState(link?.icon ?? "link");
  const save = useMutation({
    mutationFn: () => {
      const body = JSON.stringify({
        title: title.trim(),
        subtitle: subtitle.trim() || null,
        url: normalizeAddress(address),
        icon,
      });
      return link
        ? api<AdminMeetingLink>(
            `/api/v1/admin/meetings/${meetingId}/links/${link.id}`,
            { method: "PATCH", body },
          )
        : api<AdminMeetingLink>(
            `/api/v1/admin/meetings/${meetingId}/links`,
            { method: "POST", body },
          );
    },
    onSuccess() {
      onSaved();
    },
  });

  return (
    <PanelModal title={link ? "Edit link" : "Add link"} onClose={onClose}>
      <form
        className="modal-form"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <Field
          label="Title"
          name="link-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          required
          autoFocus
          maxLength={80}
        />
        <Field
          label="Subtitle (optional)"
          name="link-subtitle"
          value={subtitle}
          onChange={(event) => setSubtitle(event.target.value)}
          maxLength={120}
        />
        <Field
          label="Address"
          name="link-address"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder="https://example.com"
          required
          maxLength={2048}
          hint="If you leave off https://, we add it before saving."
        />
        <div className="field">
          <span id="link-icon-label">Icon</span>
          <div className="icon-picker" role="radiogroup" aria-labelledby="link-icon-label">
            {ICON_NAMES.map((name) => {
              const Icon = ICONS[name];
              const label = ICON_LABELS[name] ?? name;
              return (
                <button
                  key={name}
                  type="button"
                  role="radio"
                  aria-checked={icon === name}
                  className={
                    icon === name ? "icon-option icon-option--selected" : "icon-option"
                  }
                  onClick={() => setIcon(name)}
                >
                  <Icon size={20} aria-hidden="true" focusable="false" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>
        {save.isError && (
          <div className="form-error" role="alert">
            {save.error.message}
          </div>
        )}
        <div className="modal-actions">
          <Button variant="secondary" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending}>{link ? "Save changes" : "Add link"}</Button>
        </div>
      </form>
    </PanelModal>
  );
}

export function LinksPanel({ meeting }: { meeting: Meeting }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(meeting.links_title ?? "");
  const [subtitle, setSubtitle] = useState(meeting.links_subtitle ?? "");
  const [formOpen, setFormOpen] = useState(false);
  const [editingLink, setEditingLink] = useState<AdminMeetingLink | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    setTitle(meeting.links_title ?? "");
    setSubtitle(meeting.links_subtitle ?? "");
  }, [meeting.id, meeting.links_title, meeting.links_subtitle]);

  const links = useQuery({
    queryKey: ["meeting-links", meeting.id],
    queryFn: () => api<AdminMeetingLink[]>(`/api/v1/admin/meetings/${meeting.id}/links`),
  });
  const siteSettings = useQuery({
    queryKey: ["site-settings"],
    queryFn: () => api<SiteSettings>("/api/v1/admin/site-settings"),
  });
  const preview = useQuery({
    queryKey: ["meeting-links-preview", meeting.id],
    queryFn: () =>
      api<LinksPageData | null>(`/api/v1/admin/meetings/${meeting.id}/links/preview`),
  });
  const linkCount = links.data?.length ?? 0;
  const copySource = useQuery({
    queryKey: ["meeting-links-copy-source", meeting.id],
    queryFn: () =>
      api<CopySource | null>(`/api/v1/admin/meetings/${meeting.id}/links/copy-source`),
    enabled: links.data !== undefined && links.data.length === 0,
  });

  const refreshLinks = () => {
    queryClient.invalidateQueries({ queryKey: ["meeting-links", meeting.id] });
    queryClient.invalidateQueries({ queryKey: ["meeting-links-preview", meeting.id] });
    queryClient.invalidateQueries({ queryKey: ["meeting-links-copy-source", meeting.id] });
  };

  const saveHeading = useMutation({
    mutationFn: () =>
      api<Meeting>(`/api/v1/admin/meetings/${meeting.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          links_title: title.trim() || null,
          links_subtitle: subtitle.trim() || null,
        }),
      }),
    onSuccess() {
      queryClient.invalidateQueries({ queryKey: ["meetings"] });
      queryClient.invalidateQueries({ queryKey: ["meeting-links-preview", meeting.id] });
    },
  });

  const toggleHidden = useMutation({
    mutationFn: (link: AdminMeetingLink) =>
      api<AdminMeetingLink>(
        `/api/v1/admin/meetings/${meeting.id}/links/${link.id}`,
        { method: "PATCH", body: JSON.stringify({ hidden: !link.hidden }) },
      ),
    onSuccess() {
      refreshLinks();
    },
  });

  const remove = useMutation({
    mutationFn: (linkId: string) =>
      api(`/api/v1/admin/meetings/${meeting.id}/links/${linkId}`, { method: "DELETE" }),
    onSuccess() {
      refreshLinks();
    },
  });

  const copyLinks = useMutation({
    mutationFn: () =>
      api(`/api/v1/admin/meetings/${meeting.id}/links/copy`, { method: "POST" }),
    onSuccess() {
      refreshLinks();
    },
  });

  const reorder = useMutation({
    mutationFn: (linkIds: string[]) =>
      api<AdminMeetingLink[]>(`/api/v1/admin/meetings/${meeting.id}/links/order`, {
        method: "PUT",
        body: JSON.stringify({ link_ids: linkIds }),
      }),
  });

  const move = (index: number, direction: -1 | 1) => {
    if (reorder.isPending) return;
    const current = links.data ?? [];
    const target = index + direction;
    if (target < 0 || target >= current.length) return;
    const next = [...current];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    queryClient.setQueryData(["meeting-links", meeting.id], next);
    setAnnouncement(`Link moved to position ${target + 1} of ${next.length}`);
    reorder.mutate(
      next.map((link) => link.id),
      {
        onSuccess(data) {
          queryClient.setQueryData(["meeting-links", meeting.id], data);
          queryClient.invalidateQueries({ queryKey: ["meeting-links-preview", meeting.id] });
        },
        onError() {
          setAnnouncement("Could not move link. The order was not changed.");
          queryClient.invalidateQueries({ queryKey: ["meeting-links", meeting.id] });
        },
      },
    );
  };

  const openAdd = () => {
    setEditingLink(null);
    setFormOpen(true);
  };
  const openEdit = (link: AdminMeetingLink) => {
    setEditingLink(link);
    setFormOpen(true);
  };
  const closeForm = () => {
    setFormOpen(false);
    setEditingLink(null);
  };
  const handleSaved = () => {
    closeForm();
    refreshLinks();
  };

  return (
    <section className="links-panel" aria-labelledby="links-panel-title">
      <div className="drawer__section-title">
        <span id="links-panel-title">Links</span>
        <strong>
          {linkCount} of {MAX_LINKS} links used
        </strong>
      </div>
      <div className="links-panel__body">
        <div className="links-heading">
          <Field
            label="Links page title (optional)"
            name="links-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={siteSettings.data?.title ?? ""}
            maxLength={80}
          />
          <Field
            label="Links page subtitle (optional)"
            name="links-subtitle"
            value={subtitle}
            onChange={(event) => setSubtitle(event.target.value)}
            placeholder={siteSettings.data?.subtitle ?? ""}
            maxLength={160}
          />
          <div className="links-heading__actions">
            <Button
              variant="secondary"
              type="button"
              busy={saveHeading.isPending}
              onClick={() => saveHeading.mutate()}
            >
              Save title and subtitle
            </Button>
            {saveHeading.isError && (
              <div className="form-error" role="alert">
                {saveHeading.error.message}
              </div>
            )}
          </div>
        </div>

        <div className="links-toolbar">
          <Button
            type="button"
            onClick={openAdd}
            disabled={links.data !== undefined && linkCount >= MAX_LINKS}
          >
            <Plus size={17} />Add link
          </Button>
          <Button
            variant="secondary"
            type="button"
            onClick={() => {
              setPreviewOpen(true);
              preview.refetch();
            }}
          >
            Preview
          </Button>
        </div>

        <div className="visually-hidden" aria-live="polite">
          {announcement}
        </div>

        {links.isError && (
          <div className="form-error" role="alert">
            {links.error.message}
          </div>
        )}
        {links.isLoading ? (
          <p className="panel-note">Loading links…</p>
        ) : linkCount === 0 ? (
          <div className="links-empty">
            <p className="panel-note">No links yet.</p>
            {copySource.data && (
              <Button
                variant="secondary"
                type="button"
                busy={copyLinks.isPending}
                onClick={() => copyLinks.mutate()}
              >
                <Copy size={17} />{`Copy links from ${copySource.data.title} (${formatMeetingDate(copySource.data.starts_at)})`}
              </Button>
            )}
            {copyLinks.isError && (
              <div className="form-error" role="alert">
                {copyLinks.error.message}
              </div>
            )}
          </div>
        ) : (
          <ol className="link-list">
            {(links.data ?? []).map((link, index) => {
              const Icon = ICONS[link.icon] ?? ICONS.link;
              return (
                <li
                  key={link.id}
                  className={link.hidden ? "link-row link-row--hidden" : "link-row"}
                >
                  <span className="link-row__icon" aria-hidden="true">
                    <Icon size={20} focusable="false" />
                  </span>
                  <div className="link-row__body">
                    <strong>
                      {link.title}
                      {link.hidden && <span className="link-row__badge">Hidden</span>}
                    </strong>
                    {link.subtitle && <small>{link.subtitle}</small>}
                    <code>{link.url}</code>
                  </div>
                  <div className="link-row__actions">
                    <Button
                      variant="quiet"
                      type="button"
                      aria-label={`Move up ${link.title}`}
                      disabled={index === 0 || reorder.isPending}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp size={15} />Move up
                    </Button>
                    <Button
                      variant="quiet"
                      type="button"
                      aria-label={`Move down ${link.title}`}
                      disabled={index === linkCount - 1 || reorder.isPending}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown size={15} />Move down
                    </Button>
                    <Button
                      variant="quiet"
                      type="button"
                      aria-label={`Edit ${link.title}`}
                      onClick={() => openEdit(link)}
                    >
                      <Pencil size={15} />Edit
                    </Button>
                    <Button
                      variant="quiet"
                      type="button"
                      aria-label={`${link.hidden ? "Show" : "Hide"} ${link.title}`}
                      busy={toggleHidden.isPending && toggleHidden.variables?.id === link.id}
                      onClick={() => toggleHidden.mutate(link)}
                    >
                      {link.hidden ? <Eye size={15} /> : <EyeOff size={15} />}
                      {link.hidden ? "Show" : "Hide"}
                    </Button>
                    <Button
                      variant="quiet"
                      type="button"
                      aria-label={`Delete ${link.title}`}
                      onClick={() => {
                        if (window.confirm(`Delete "${link.title}"?`)) remove.mutate(link.id);
                      }}
                    >
                      <Trash2 size={15} />Delete
                    </Button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {reorder.isError && (
          <div className="form-error" role="alert">
            {reorder.error.message}
          </div>
        )}
        {toggleHidden.isError && (
          <div className="form-error" role="alert">
            {toggleHidden.error.message}
          </div>
        )}
        {remove.isError && (
          <div className="form-error" role="alert">
            {remove.error.message}
          </div>
        )}
      </div>

      {formOpen && (
        <LinkFormModal
          key={editingLink?.id ?? "new"}
          meetingId={meeting.id}
          link={editingLink}
          onClose={closeForm}
          onSaved={handleSaved}
        />
      )}
      {previewOpen && (
        <PanelModal title="Link page preview" onClose={() => setPreviewOpen(false)}>
          <div className="links-preview">
            <div className="links-preview__banner">
              <strong>Preview</strong>
              <span>This is how visitors will see the links page.</span>
            </div>
            {preview.isLoading ? (
              <p className="panel-note">Loading preview…</p>
            ) : preview.isError ? (
              <div className="form-error" role="alert">
                {preview.error.message}
              </div>
            ) : preview.data ? (
              <LinksPage page={preview.data} />
            ) : (
              <p className="panel-note">No visible links yet</p>
            )}
          </div>
        </PanelModal>
      )}
    </section>
  );
}
