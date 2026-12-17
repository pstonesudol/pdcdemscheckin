import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
      if (state.refuseAddress && body.facebook === state.refuseAddress) {
        throw new ApiError(422, state.errorMessage ?? "Address must use https");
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
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SiteSettingsPanel />
    </QueryClientProvider>,
  );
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

  it("shows the server message when an address is refused and keeps the form open", async () => {
    setupApi({
      refuseAddress: "http://facebook.com/pdc",
      errorMessage: "Address must use https",
    });
    renderPanel();

    const facebook = await screen.findByLabelText("Facebook");
    fireEvent.change(facebook, { target: { value: "http://facebook.com/pdc" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Address must use https");
    expect(screen.getByLabelText("Facebook")).toHaveValue("http://facebook.com/pdc");
    expect(screen.getByRole("button", { name: "Save settings" })).toBeInTheDocument();
  });
});
