import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, api } from "./api";
import type { SiteSettings } from "./api";
import { SiteSettingsPanel } from "./SiteSettingsPanel";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, api: vi.fn() };
});

const mockApi = vi.mocked(api);

const emptySettings: SiteSettings = {
  title: "",
  subtitle: "",
  facebook: null,
  instagram: null,
  tiktok: null,
  threads: null,
  x: null,
  bluesky: null,
  website: null,
};

interface FakeState {
  siteSettings: SiteSettings;
  refuseAddress?: string;
  errorMessage?: string;
  errorDetails?: unknown;
  waitForSave?: () => Promise<void>;
}

function setupApi(initial: Partial<FakeState> = {}) {
  const state: FakeState = {
    siteSettings: { ...emptySettings },
    ...initial,
  };

  mockApi.mockImplementation(async (path, options) => {
    const method = (options?.method ?? "GET").toUpperCase();
    if (path === "/api/v1/admin/site-settings" && method === "GET") {
      return { ...state.siteSettings };
    }
    if (path === "/api/v1/admin/site-settings" && method === "PUT") {
      const body = JSON.parse(String(options?.body)) as SiteSettings;
      if (state.waitForSave) await state.waitForSave();
      if (state.refuseAddress && body.facebook === state.refuseAddress) {
        throw new ApiError(
          422,
          state.errorMessage ?? "Please check the highlighted fields",
          state.errorDetails ?? [
            {
              type: "value_error",
              loc: ["facebook"],
              msg: "Value error, Address must use https",
            },
          ],
        );
      }
      state.siteSettings = { ...body };
      return { ...state.siteSettings };
    }
    throw new Error(`Unexpected API call ${method} ${path}`);
  });

  return state;
}

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 15_000 }, mutations: { retry: 0 } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <SiteSettingsPanel />
    </QueryClientProvider>,
  );
  return { ...view, client };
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

describe("SiteSettingsPanel", () => {
  it("loads existing settings into the form on mount", async () => {
    setupApi({
      siteSettings: {
        title: "Site title",
        subtitle: "Site subtitle",
        facebook: "https://facebook.com/pdc",
        instagram: "https://instagram.com/pdc",
        tiktok: null,
        threads: null,
        x: "https://x.com/pdc",
        bluesky: null,
        website: "https://pdcdems.example",
      },
    });
    renderPanel();

    await waitFor(() => {
      expect(screen.getByLabelText("Default title")).toHaveValue("Site title");
    });
    expect(screen.getByLabelText("Default subtitle")).toHaveValue("Site subtitle");
    expect(screen.getByLabelText("Facebook")).toHaveValue("https://facebook.com/pdc");
    expect(screen.getByLabelText("Instagram")).toHaveValue("https://instagram.com/pdc");
    expect(screen.getByLabelText("TikTok")).toHaveValue("");
    expect(screen.getByLabelText("Threads")).toHaveValue("");
    expect(screen.getByLabelText("X")).toHaveValue("https://x.com/pdc");
    expect(screen.getByLabelText("Bluesky")).toHaveValue("");
    expect(screen.getByLabelText("Website")).toHaveValue("https://pdcdems.example");
  });

  it("saves the full body and adds https to a bare domain", async () => {
    setupApi();
    renderPanel();

    const title = await screen.findByLabelText("Default title");
    fireEvent.change(title, { target: { value: "Site title" } });
    fireEvent.change(screen.getByLabelText("Default subtitle"), {
      target: { value: "Site subtitle" },
    });
    fireEvent.change(screen.getByLabelText("Facebook"), {
      target: { value: "facebook.com/pdc" },
    });
    fireEvent.change(screen.getByLabelText("Instagram"), {
      target: { value: "https://instagram.com/pdc" },
    });
    fireEvent.change(screen.getByLabelText("X"), {
      target: { value: "x.com/pdc" },
    });
    fireEvent.change(screen.getByLabelText("Website"), {
      target: { value: "pdcdems.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() => {
      expect(findCall("PUT", "/api/v1/admin/site-settings")).toEqual({
        title: "Site title",
        subtitle: "Site subtitle",
        facebook: "https://facebook.com/pdc",
        instagram: "https://instagram.com/pdc",
        tiktok: null,
        threads: null,
        x: "https://x.com/pdc",
        bluesky: null,
        website: "https://pdcdems.example",
      });
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Facebook")).toHaveValue("https://facebook.com/pdc");
      expect(screen.getByLabelText("Website")).toHaveValue("https://pdcdems.example");
    });
  });

  it("clears an emptied address by sending null and reflects it after save", async () => {
    const state = setupApi({
      siteSettings: {
        ...emptySettings,
        title: "Site title",
        facebook: "https://facebook.com/pdc",
        website: "https://pdcdems.example",
      },
    });
    renderPanel();

    const facebook = await screen.findByLabelText("Facebook");
    await waitFor(() => {
      expect(facebook).toHaveValue("https://facebook.com/pdc");
    });
    fireEvent.change(facebook, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() => {
      expect(findCall("PUT", "/api/v1/admin/site-settings")).toMatchObject({
        facebook: null,
        website: "https://pdcdems.example",
      });
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Facebook")).toHaveValue("");
    });
    expect(state.siteSettings.facebook).toBeNull();
  });

  it("shows field-specific validation details when an address is refused", async () => {
    setupApi({
      refuseAddress: "http://facebook.com/pdc",
    });
    renderPanel();

    const facebook = await screen.findByLabelText("Facebook");
    fireEvent.change(facebook, { target: { value: "http://facebook.com/pdc" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Facebook: Address must use https");
    expect(alert).not.toHaveTextContent("Please check the highlighted fields");
    expect(screen.getByLabelText("Facebook")).toHaveValue("http://facebook.com/pdc");
    expect(screen.getByRole("button", { name: "Save settings" })).toBeInTheDocument();
  });

  it("keeps edits made while a save is pending", async () => {
    let finishSave!: () => void;
    const pendingSave = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    setupApi({
      siteSettings: { ...emptySettings, title: "Site title" },
      waitForSave: () => pendingSave,
    });
    renderPanel();

    const title = await screen.findByLabelText("Default title");
    await waitFor(() => {
      expect(title).toHaveValue("Site title");
    });
    fireEvent.change(title, { target: { value: "First title" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => {
      expect(findCall("PUT", "/api/v1/admin/site-settings")).toMatchObject({
        title: "First title",
      });
    });

    fireEvent.change(title, { target: { value: "Second title" } });
    await act(async () => {
      finishSave();
      await pendingSave;
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save settings" })).toBeEnabled();
    });
    expect(screen.getByLabelText("Default title")).toHaveValue("Second title");
  });

  it("keeps unsaved edits when settings refetch in the background", async () => {
    const state = setupApi({
      siteSettings: {
        ...emptySettings,
        title: "Site title",
        facebook: "https://facebook.com/pdc",
      },
    });
    const { client } = renderPanel();

    const title = await screen.findByLabelText("Default title");
    await waitFor(() => {
      expect(title).toHaveValue("Site title");
    });
    fireEvent.change(title, { target: { value: "My draft title" } });
    fireEvent.change(screen.getByLabelText("Website"), {
      target: { value: "draft.example" },
    });

    state.siteSettings = {
      ...state.siteSettings,
      title: "Another organizer's title",
      facebook: "https://facebook.com/other",
    };
    await act(async () => {
      await client.refetchQueries({ queryKey: ["site-settings"] });
    });

    expect(screen.getByLabelText("Default title")).toHaveValue("My draft title");
    expect(screen.getByLabelText("Website")).toHaveValue("draft.example");
    expect(screen.getByLabelText("Facebook")).toHaveValue("https://facebook.com/pdc");
  });
});
