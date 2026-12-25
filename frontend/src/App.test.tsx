import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import { api } from "./api";
import type { PublicConfig } from "./api";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, api: vi.fn() };
});

const mockApi = vi.mocked(api);

function renderApp() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

function setupConfig(environment: PublicConfig["environment"]) {
  mockApi.mockImplementation(async (path) => {
    if (path === "/api/v1/public/config") return { environment };
    if (path === "/api/v1/public/meetings/active") {
      return { active: false, meeting: null };
    }
    throw new Error(`Unexpected path ${path}`);
  });
}

beforeEach(() => {
  mockApi.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
  document.documentElement.removeAttribute("data-env-banner");
  document.documentElement.style.removeProperty("--env-banner-height");
});

describe("StagingBanner", () => {
  it("shows the Staging label in staging", async () => {
    setupConfig("staging");
    renderApp();

    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent("Staging");
    expect(banner).toHaveTextContent(/test data only/i);
  });

  it.each(["production", "development"] as const)(
    "does not show the staging label in %s",
    async (environment) => {
      setupConfig(environment);
      renderApp();

      await waitFor(() => {
        expect(mockApi).toHaveBeenCalledWith("/api/v1/public/config");
      });
      expect(await screen.findByText("No meeting is active")).toBeInTheDocument();
      expect(screen.queryByText("Staging")).not.toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    },
  );

  it("does not show a banner while the config query is pending", () => {
    mockApi.mockImplementation((path) => {
      if (path === "/api/v1/public/config") return new Promise(() => {});
      if (path === "/api/v1/public/meetings/active") {
        return Promise.resolve({ active: false, meeting: null });
      }
      return Promise.reject(new Error(`Unexpected path ${path}`));
    });
    renderApp();

    expect(screen.queryByText("Staging")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("does not show a banner when the config query fails", async () => {
    mockApi.mockImplementation(async (path) => {
      if (path === "/api/v1/public/config") throw new Error("offline");
      if (path === "/api/v1/public/meetings/active") {
        return { active: false, meeting: null };
      }
      throw new Error(`Unexpected path ${path}`);
    });
    renderApp();

    expect(await screen.findByText("No meeting is active")).toBeInTheDocument();
    expect(screen.queryByText("Staging")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

const routeCases = [
  {
    name: "check-in",
    path: "/checkin/meeting-token",
    readyText: "Check-in opens soon",
  },
  { name: "admin", path: "/admin", readyText: "Organizer workspace" },
  {
    name: "setup-password",
    path: "/setup-password/setup-token",
    readyText: "Setup link expired",
  },
] as const;

function setupRouteConfig(
  environment: PublicConfig["environment"],
  route: (typeof routeCases)[number]["name"],
) {
  mockApi.mockImplementation(async (path) => {
    if (path === "/api/v1/public/config") return { environment };
    if (route === "check-in" && path === "/api/v1/public/meetings/meeting-token") {
      return {
        id: "meeting-1",
        title: "July Monthly Meeting",
        starts_at: "2026-07-27T23:00:00+00:00",
        location: "Phoenixville Recreation Center",
        attendee_message: null,
        status: "draft",
      };
    }
    if (route === "admin" && path === "/api/v1/auth/me") {
      throw new Error("signed out");
    }
    if (route === "setup-password" && path === "/api/v1/auth/password-setup/setup-token") {
      throw new Error("expired");
    }
    throw new Error(`Unexpected path ${path}`);
  });
}

describe.each(routeCases)("StagingBanner on the $name route", ({ name, path, readyText }) => {
  it("shows the Staging label in staging", async () => {
    window.history.pushState({}, "", path);
    setupRouteConfig("staging", name);
    renderApp();

    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent("Staging");
    expect(banner).toHaveTextContent(/test data only/i);
    expect(await screen.findByText(readyText)).toBeInTheDocument();
  });

  it("does not show the Staging label in production", async () => {
    window.history.pushState({}, "", path);
    setupRouteConfig("production", name);
    renderApp();

    expect(await screen.findByText(readyText)).toBeInTheDocument();
    await waitFor(() => {
      expect(mockApi).toHaveBeenCalledWith("/api/v1/public/config");
    });
    expect(screen.queryByText("Staging")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
