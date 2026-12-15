import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CreateMeetingModal } from "./AdminPage";
import { ApiError, api, normalizeAddress } from "./api";
import type {
  AdminMeetingLink,
  CopySource,
  LinksPage as LinksPageData,
  Meeting,
} from "./api";
import { LinksPanel } from "./LinksPanel";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, api: vi.fn() };
});

const mockApi = vi.mocked(api);

const meeting: Meeting = {
  id: "m1",
  title: "September Monthly Meeting",
  starts_at: "2026-09-01T23:00:00+00:00",
  location: "Community Center",
  attendee_message: null,
  status: "draft",
  links_title: null,
  links_subtitle: null,
};

const copySource: CopySource = {
  id: "source-1",
  title: "August Monthly Meeting",
  starts_at: "2026-08-01T23:00:00+00:00",
  location: null,
  attendee_message: null,
  status: "closed",
  links_title: null,
  links_subtitle: null,
  link_count: 2,
};

function makeLink(overrides: Partial<AdminMeetingLink> & { id: string; title: string }): AdminMeetingLink {
  return {
    meeting_id: meeting.id,
    position: 0,
    subtitle: null,
    url: "https://example.com/link",
    icon: "link",
    hidden: false,
    ...overrides,
  };
}

interface FakeState {
  links: AdminMeetingLink[];
  preview: LinksPageData | null;
  copySource: CopySource | null;
  siteSettings: { title: string; subtitle: string };
  meeting: Meeting;
  refuseAddress?: string;
  failToggle?: string;
  failReorder?: string;
  holdReorder?: Promise<void>;
}

function setupApi(initial: Partial<FakeState> = {}) {
  const state: FakeState = {
    links: [],
    preview: null,
    copySource: null,
    siteSettings: { title: "Site wide title", subtitle: "Site wide subtitle" },
    meeting: { ...meeting },
    ...initial,
  };
  let nextId = state.links.length + 1;

  mockApi.mockImplementation(async (path, options) => {
    const method = (options?.method ?? "GET").toUpperCase();
    const body = options?.body ? JSON.parse(String(options.body)) : {};

    if (path === "/api/v1/admin/site-settings" && method === "GET") {
      return state.siteSettings;
    }
    if (path === "/api/v1/admin/links/copy-source" && method === "GET") {
      return state.copySource;
    }
    if (path === "/api/v1/admin/meetings" && method === "POST") {
      return { ...state.meeting, id: "created-meeting", title: body.title, starts_at: body.starts_at };
    }
    if (path === `/api/v1/admin/meetings/${meeting.id}` && method === "PATCH") {
      state.meeting = { ...state.meeting, ...body };
      return state.meeting;
    }
    if (path === `/api/v1/admin/meetings/${meeting.id}/links` && method === "GET") {
      return state.links.map((link) => ({ ...link }));
    }
    if (path === `/api/v1/admin/meetings/${meeting.id}/links` && method === "POST") {
      if (state.refuseAddress && body.url === state.refuseAddress) {
        throw new ApiError(422, "Address must include a host");
      }
      const link = makeLink({
        id: `link-${nextId++}`,
        position: state.links.length,
        title: body.title,
        subtitle: body.subtitle,
        url: body.url,
        icon: body.icon,
        hidden: false,
      });
      state.links.push(link);
      return { ...link };
    }
    if (path === `/api/v1/admin/meetings/${meeting.id}/links/order` && method === "PUT") {
      if (state.holdReorder) await state.holdReorder;
      if (state.failReorder !== undefined) throw new ApiError(409, state.failReorder);
      const byId = new Map(state.links.map((link) => [link.id, link]));
      state.links = (body.link_ids as string[]).map((id, index) => ({
        ...byId.get(id)!,
        position: index,
      }));
      return state.links.map((link) => ({ ...link }));
    }
    if (path === `/api/v1/admin/meetings/${meeting.id}/links/copy-source` && method === "GET") {
      return state.copySource;
    }
    if (path === `/api/v1/admin/meetings/${meeting.id}/links/copy` && method === "POST") {
      if (state.copySource) {
        state.links.push(
          makeLink({
            id: `link-${nextId++}`,
            position: 0,
            title: "Copied link",
            icon: "agenda",
          }),
        );
        return { copied: 1, source_meeting_id: state.copySource.id };
      }
      return { copied: 0, source_meeting_id: null };
    }
    if (path === `/api/v1/admin/meetings/${meeting.id}/links/preview` && method === "GET") {
      return state.preview;
    }
    const linkMatch = path.match(
      new RegExp(`^/api/v1/admin/meetings/${meeting.id}/links/([^/]+)$`),
    );
    if (linkMatch) {
      const id = linkMatch[1];
      if (method === "PATCH") {
        if (state.failToggle !== undefined && "hidden" in body) {
          throw new ApiError(500, state.failToggle);
        }
        if (state.refuseAddress && body.url === state.refuseAddress) {
          throw new ApiError(422, "Address must include a host");
        }
        state.links = state.links.map((link) =>
          link.id === id ? { ...link, ...body } : link,
        );
        return { ...state.links.find((link) => link.id === id)! };
      }
      if (method === "DELETE") {
        state.links = state.links.filter((link) => link.id !== id);
        return { deleted: true };
      }
    }
    throw new Error(`Unexpected API call ${method} ${path}`);
  });

  return state;
}

function renderPanel(meetingOverride: Meeting = meeting) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <LinksPanel meeting={meetingOverride} />
    </QueryClientProvider>,
  );
}

function renderCreateModal(onCreated = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  });
  render(
    <QueryClientProvider client={client}>
      <CreateMeetingModal onClose={() => {}} onCreated={onCreated} />
    </QueryClientProvider>,
  );
  return onCreated;
}

function findCall(method: string, path: string) {
  const call = mockApi.mock.calls.find(
    ([callPath, options]) =>
      callPath === path && ((options?.method ?? "GET").toUpperCase() === method),
  );
  if (!call) throw new Error(`No ${method} ${path} call`);
  return call[1]?.body ? JSON.parse(String(call[1].body)) : undefined;
}

beforeEach(() => {
  mockApi.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("normalizeAddress", () => {
  it("trims and adds https only when a scheme is missing", () => {
    expect(normalizeAddress("  example.com/path  ")).toBe("https://example.com/path");
    expect(normalizeAddress("https://example.com")).toBe("https://example.com");
    expect(normalizeAddress("HTTP://example.com")).toBe("HTTP://example.com");
    expect(normalizeAddress("mailto:person@example.com")).toBe("mailto:person@example.com");
    expect(normalizeAddress("ftp://example.com/file")).toBe("ftp://example.com/file");
    expect(normalizeAddress("tel:6105550100")).toBe("tel:6105550100");
    expect(normalizeAddress("example.com:8080/path")).toBe("https://example.com:8080/path");
    expect(normalizeAddress("localhost:3000")).toBe("https://localhost:3000");
  });
});

describe("LinksPanel", () => {
  it("adds a link with a normalized address and visible icon names", async () => {
    setupApi();
    renderPanel();

    expect(await screen.findByText("0 of 30 links used")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));

    const dialog = screen.getByRole("dialog", { name: "Add link" });
    expect(within(dialog).getAllByRole("radio")).toHaveLength(16);
    expect(within(dialog).getByRole("radio", { name: "Agenda" })).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: "Sign up" })).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Agenda" } });
    fireEvent.change(within(dialog).getByLabelText(/^Address/), {
      target: { value: "example.com/agenda" },
    });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Calendar" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add link" }));

    await waitFor(() => {
      const body = findCall("POST", `/api/v1/admin/meetings/${meeting.id}/links`);
      expect(body).toMatchObject({
        title: "Agenda",
        subtitle: null,
        url: "https://example.com/agenda",
        icon: "calendar",
      });
    });
    expect(await screen.findByText("1 of 30 links used")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("edits an existing link", async () => {
    setupApi({
      links: [
        makeLink({
          id: "link-1",
          title: "Old title",
          subtitle: "Old subtitle",
          url: "https://example.com/old",
          icon: "agenda",
        }),
      ],
    });
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Edit Old title" }));
    const dialog = screen.getByRole("dialog", { name: "Edit link" });
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "New title" } });
    fireEvent.change(within(dialog).getByLabelText(/^Address/), {
      target: { value: "https://example.com/new" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      const body = findCall("PATCH", `/api/v1/admin/meetings/${meeting.id}/links/link-1`);
      expect(body).toMatchObject({
        title: "New title",
        subtitle: "Old subtitle",
        url: "https://example.com/new",
        icon: "agenda",
      });
    });
    expect(await screen.findByText("New title")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reorders with a keyboard operable button and announces the new position", async () => {
    setupApi({
      links: [
        makeLink({ id: "one", title: "First", position: 0 }),
        makeLink({ id: "two", title: "Second", position: 1 }),
        makeLink({ id: "three", title: "Third", position: 2 }),
      ],
    });
    renderPanel();

    const moveDown = await screen.findByRole("button", { name: "Move down First" });
    expect(moveDown.tagName).toBe("BUTTON");
    moveDown.focus();
    expect(moveDown).toHaveFocus();
    // jsdom does not fire click for synthetic key presses on native buttons.
    fireEvent.keyDown(moveDown, { key: "Enter", code: "Enter" });
    fireEvent.click(moveDown);

    expect(await screen.findByText("Link moved to position 2 of 3")).toBeInTheDocument();
    await waitFor(() => {
      const body = findCall("PUT", `/api/v1/admin/meetings/${meeting.id}/links/order`);
      expect(body).toEqual({ link_ids: ["two", "one", "three"] });
    });
    const rows = screen.getAllByRole("listitem");
    expect(within(rows[0]).getByText("Second")).toBeInTheDocument();
    expect(within(rows[1]).getByText("First")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Third")).toBeInTheDocument();
  });

  it("disables moves while a reorder request is pending", async () => {
    let release: () => void = () => {};
    const holdReorder = new Promise<void>((resolve) => {
      release = resolve;
    });
    setupApi({
      links: [
        makeLink({ id: "one", title: "First", position: 0 }),
        makeLink({ id: "two", title: "Second", position: 1 }),
      ],
      holdReorder,
    });
    renderPanel();

    const moveDown = await screen.findByRole("button", { name: "Move down First" });
    fireEvent.click(moveDown);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Move down First" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Move up First" })).toBeDisabled();
    });
    const orderCalls = () =>
      mockApi.mock.calls.filter(
        ([path, options]) =>
          path === `/api/v1/admin/meetings/${meeting.id}/links/order` &&
          options?.method === "PUT",
      );
    expect(orderCalls()).toHaveLength(1);

    release();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Move up First" })).toBeEnabled();
    });
    expect(orderCalls()).toHaveLength(1);
  });

  it("shows the server message when reordering fails and clears the success announcement", async () => {
    setupApi({
      links: [
        makeLink({ id: "one", title: "First", position: 0 }),
        makeLink({ id: "two", title: "Second", position: 1 }),
      ],
      failReorder: "Links changed in another session. Reload and try again.",
    });
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Move down First" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Links changed in another session. Reload and try again.");
    expect(screen.queryByText("Link moved to position 2 of 2")).not.toBeInTheDocument();
    await waitFor(() => {
      const rows = screen.getAllByRole("listitem");
      expect(within(rows[0]).getByText("First")).toBeInTheDocument();
    });
  });

  it("shows the server message when hiding a link fails", async () => {
    setupApi({
      links: [makeLink({ id: "one", title: "Agenda", icon: "agenda" })],
      failToggle: "Could not update the link",
    });
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Hide Agenda" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not update the link");
  });

  it("hides and shows a link", async () => {
    setupApi({
      links: [makeLink({ id: "one", title: "Agenda", icon: "agenda" })],
    });
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Hide Agenda" }));
    await waitFor(() => {
      expect(findCall("PATCH", `/api/v1/admin/meetings/${meeting.id}/links/one`)).toEqual({
        hidden: true,
      });
    });
    expect(await screen.findByText("Hidden")).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: "Show Agenda" }));
    await waitFor(() => {
      const calls = mockApi.mock.calls.filter(
        ([path, options]) =>
          path === `/api/v1/admin/meetings/${meeting.id}/links/one` &&
          options?.method === "PATCH",
      );
      expect(JSON.parse(String(calls.at(-1)?.[1]?.body))).toEqual({ hidden: false });
    });
    await waitFor(() => {
      expect(screen.queryByText("Hidden")).not.toBeInTheDocument();
    });
  });

  it("asks for confirmation before deleting", async () => {
    setupApi({
      links: [makeLink({ id: "one", title: "Agenda", icon: "agenda" })],
    });
    renderPanel();

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(await screen.findByRole("button", { name: "Delete Agenda" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(
      mockApi.mock.calls.some(
        ([path, options]) =>
          path === `/api/v1/admin/meetings/${meeting.id}/links/one` &&
          options?.method === "DELETE",
      ),
    ).toBe(false);
    expect(screen.getByText("Agenda")).toBeInTheDocument();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete Agenda" }));
    await waitFor(() => {
      expect(
        mockApi.mock.calls.some(
          ([path, options]) =>
            path === `/api/v1/admin/meetings/${meeting.id}/links/one` &&
            options?.method === "DELETE",
        ),
      ).toBe(true);
    });
    expect(await screen.findByText("0 of 30 links used")).toBeInTheDocument();
  });

  it("offers to copy links into an existing meeting without links", async () => {
    setupApi({ copySource });
    renderPanel();

    const copyButton = await screen.findByRole("button", {
      name: /Copy links from August Monthly Meeting/,
    });
    fireEvent.click(copyButton);

    await waitFor(() => {
      expect(
        mockApi.mock.calls.some(
          ([path, options]) =>
            path === `/api/v1/admin/meetings/${meeting.id}/links/copy` &&
            options?.method === "POST",
        ),
      ).toBe(true);
    });
    expect(await screen.findByText("Copied link")).toBeInTheDocument();
  });

  it("disables adding at 30 links", async () => {
    setupApi({
      links: Array.from({ length: 30 }, (_, index) =>
        makeLink({ id: `link-${index}`, title: `Link ${index}`, position: index }),
      ),
    });
    renderPanel();

    expect(await screen.findByText("30 of 30 links used")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add link" })).toBeDisabled();
  });

  it("shows the server message when an address is refused", async () => {
    setupApi({ refuseAddress: "https://bad host" });
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Add link" }));
    const dialog = screen.getByRole("dialog", { name: "Add link" });
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Broken" } });
    fireEvent.change(within(dialog).getByLabelText(/^Address/), {
      target: { value: "bad host" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add link" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Address must include a host");
    expect(screen.getByRole("dialog", { name: "Add link" })).toBeInTheDocument();
  });

  it("previews a draft meeting as visitors will see it", async () => {
    const preview: LinksPageData = {
      title: "Draft links page",
      subtitle: "Still being prepared",
      social_links: [{ platform: "website", url: "https://example.com" }],
      links: [
        {
          id: "one",
          title: "Agenda",
          subtitle: null,
          url: "https://example.com/agenda",
          icon: "agenda",
        },
      ],
    };
    setupApi({
      preview,
      links: [makeLink({ id: "one", title: "Agenda", icon: "agenda" })],
    });
    renderPanel({ ...meeting, status: "draft" });

    fireEvent.click(await screen.findByRole("button", { name: "Preview" }));
    const dialog = screen.getByRole("dialog", { name: "Link page preview" });
    expect(within(dialog).getByText("Preview")).toBeInTheDocument();
    expect(within(dialog).getByText("This is how visitors will see the links page.")).toBeInTheDocument();
    expect(
      await within(dialog).findByRole("heading", { name: "Draft links page" }),
    ).toBeInTheDocument();
    const link = within(dialog).getByRole("link", { name: /Agenda/ });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("says when the preview has no visible links yet", async () => {
    setupApi({
      preview: null,
      links: [makeLink({ id: "hidden", title: "Hidden link", hidden: true })],
    });
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Preview" }));
    const dialog = screen.getByRole("dialog", { name: "Link page preview" });
    expect(await within(dialog).findByText("No visible links yet")).toBeInTheDocument();
  });

  it("uses site-wide settings as placeholders and saves meeting title overrides", async () => {
    setupApi();
    renderPanel();

    const titleInput = await screen.findByLabelText("Links page title (optional)");
    const subtitleInput = screen.getByLabelText("Links page subtitle (optional)");
    await waitFor(() => {
      expect(titleInput).toHaveAttribute("placeholder", "Site wide title");
      expect(subtitleInput).toHaveAttribute("placeholder", "Site wide subtitle");
    });
    fireEvent.change(titleInput, { target: { value: "Meeting links" } });
    fireEvent.change(subtitleInput, { target: { value: "Just for this meeting" } });
    fireEvent.click(screen.getByRole("button", { name: "Save title and subtitle" }));

    await waitFor(() => {
      expect(findCall("PATCH", `/api/v1/admin/meetings/${meeting.id}`)).toEqual({
        links_title: "Meeting links",
        links_subtitle: "Just for this meeting",
      });
    });
  });
});

describe("CreateMeetingModal copy links checkbox", () => {
  function fillMeetingForm() {
    fireEvent.change(screen.getByLabelText("Meeting title"), {
      target: { value: "October Monthly Meeting" },
    });
    fireEvent.change(screen.getByLabelText("Date and time"), {
      target: { value: "2026-10-01T19:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create meeting" }));
  }

  it("is ticked by default and sends copy_links true", async () => {
    setupApi({ copySource });
    renderCreateModal();

    const checkbox = await screen.findByRole("checkbox", {
      name: /Copy links from August Monthly Meeting/,
    });
    expect(checkbox).toBeChecked();
    fillMeetingForm();

    await waitFor(() => {
      expect(findCall("POST", "/api/v1/admin/meetings")).toMatchObject({
        title: "October Monthly Meeting",
        copy_links: true,
      });
    });
  });

  it("sends copy_links false when it is unticked", async () => {
    setupApi({ copySource });
    renderCreateModal();

    const checkbox = await screen.findByRole("checkbox", {
      name: /Copy links from August Monthly Meeting/,
    });
    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();
    fillMeetingForm();

    await waitFor(() => {
      expect(findCall("POST", "/api/v1/admin/meetings")).toMatchObject({
        title: "October Monthly Meeting",
        copy_links: false,
      });
    });
  });

  it("hides the checkbox and sends copy_links false when there is no source", async () => {
    setupApi({ copySource: null });
    renderCreateModal();

    await waitFor(() => {
      expect(
        mockApi.mock.calls.some(([path]) => path === "/api/v1/admin/links/copy-source"),
      ).toBe(true);
    });
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fillMeetingForm();

    await waitFor(() => {
      expect(findCall("POST", "/api/v1/admin/meetings")).toMatchObject({
        title: "October Monthly Meeting",
        copy_links: false,
      });
    });
  });
});
