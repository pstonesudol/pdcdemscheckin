import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, api } from "./api";
import type { LinksPage as LinksPageData, Meeting } from "./api";
import { CheckinPage } from "./CheckinPage";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, api: vi.fn() };
});

const mockApi = vi.mocked(api);
const TOKEN = "september-token";
const CODE_KEY = `pdc-links-code:${TOKEN}`;

const linksPage: LinksPageData = {
  title: "September meeting links",
  subtitle: "Helpful links from tonight",
  social_links: [{ platform: "facebook", url: "https://facebook.com/example" }],
  links: [
    {
      id: "agenda-id",
      title: "Agenda",
      subtitle: "Tonight's agenda",
      url: "https://example.com/agenda",
      icon: "agenda",
    },
  ],
};

const openMeeting: Meeting = {
  id: "meeting-1",
  title: "September Monthly Meeting",
  starts_at: "2026-09-01T23:00:00+00:00",
  location: "Community Center",
  attendee_message: null,
  status: "open",
};

function renderCheckin() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <CheckinPage token={TOKEN} />
    </QueryClientProvider>,
  );
}

function meetingPath() {
  return `/api/v1/public/meetings/${TOKEN}`;
}

async function enterEmail(email = "ada@example.com") {
  const input = await screen.findByLabelText("Email address");
  fireEvent.change(input, { target: { value: email } });
  fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
}

async function completeNewProfile() {
  await enterEmail();
  expect(await screen.findByText("Great to meet you.")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Ada" } });
  fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Lovelace" } });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: /Create profile & check in/ }));
}

beforeEach(() => {
  window.localStorage.clear();
  mockApi.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("CheckinPage links", () => {
  it("shows links after the phoenix step on a first check-in and stores only the code", async () => {
    mockApi.mockImplementation(async (path) => {
      if (path === meetingPath()) return openMeeting;
      if (path.endsWith("/lookup")) return { found: false };
      if (path.endsWith("/profiles")) {
        return {
          checked_in: true,
          created: true,
          first_name: "Ada",
          committee_person: false,
          links_page: linksPage,
          links_code: "first-code",
        };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { container } = renderCheckin();
    await completeNewProfile();

    expect(await screen.findByText(/Thanks for being here, Ada!/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "September meeting links" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Agenda/ })).toBeInTheDocument();
    expect(screen.queryByText(/You can close this page\./)).not.toBeInTheDocument();
    expect(screen.getByText(/Meeting links are below\./)).toBeInTheDocument();
    expect(container.querySelector(".phoenix-celebration")).toBeInTheDocument();
    expect(window.localStorage.getItem(CODE_KEY)).toBe("first-code");
    expect(Object.keys(window.localStorage)).toEqual([CODE_KEY]);
    expect(window.localStorage.getItem(CODE_KEY)).not.toContain("Agenda");
  });

  it("shows links right away for someone already checked in", async () => {
    mockApi.mockImplementation(async (path) => {
      if (path === meetingPath()) return openMeeting;
      if (path.endsWith("/lookup")) {
        return {
          found: true,
          first_name: "Ada",
          last_name: "Lovelace",
          email: "ada@example.com",
          phone: null,
          committee_person: false,
          already_checked_in: true,
          links_page: linksPage,
          links_code: "already-code",
        };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const { container } = renderCheckin();
    await enterEmail();

    expect(await screen.findByText(/You’re all set, Ada/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "September meeting links" })).toBeInTheDocument();
    expect(container.querySelector(".phoenix-celebration")).not.toBeInTheDocument();
    expect(window.localStorage.getItem(CODE_KEY)).toBe("already-code");
  });

  it("sends a returning phone straight to the links with a stored code and focuses the title", async () => {
    window.localStorage.setItem(CODE_KEY, "stored-code");
    mockApi.mockImplementation(async (path, options) => {
      if (path === meetingPath()) return openMeeting;
      if (path === `${meetingPath()}/links`) {
        expect(options?.headers).toEqual({ "X-Links-Code": "stored-code" });
        expect(path).not.toContain("stored-code");
        return linksPage;
      }
      throw new Error(`Unexpected path ${path}`);
    });

    renderCheckin();

    const heading = await screen.findByRole("heading", { name: "September meeting links" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Check in someone else" }));
    expect(await screen.findByLabelText("Email address")).toBeInTheDocument();
  });

  it("removes a refused code and shows the email form", async () => {
    window.localStorage.setItem(CODE_KEY, "old-code");
    mockApi.mockImplementation(async (path) => {
      if (path === meetingPath()) return openMeeting;
      if (path === `${meetingPath()}/links`) {
        throw new ApiError(403, "Links code is not valid for this meeting");
      }
      throw new Error(`Unexpected path ${path}`);
    });

    renderCheckin();

    expect(await screen.findByLabelText("Email address")).toBeInTheDocument();
    expect(window.localStorage.getItem(CODE_KEY)).toBeNull();
  });

  it("keeps the code and shows the email form when loading links fails another way", async () => {
    window.localStorage.setItem(CODE_KEY, "still-good-code");
    mockApi.mockImplementation(async (path) => {
      if (path === meetingPath()) return openMeeting;
      if (path === `${meetingPath()}/links`) throw new Error("Network down");
      throw new Error(`Unexpected path ${path}`);
    });

    renderCheckin();

    expect(await screen.findByLabelText("Email address")).toBeInTheDocument();
    expect(window.localStorage.getItem(CODE_KEY)).toBe("still-good-code");
  });

  it("still works when storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("Storage blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Storage blocked");
    });
    mockApi.mockImplementation(async (path) => {
      if (path === meetingPath()) return openMeeting;
      if (path.endsWith("/lookup")) {
        return {
          found: true,
          first_name: "Ada",
          last_name: "Lovelace",
          email: "ada@example.com",
          phone: null,
          committee_person: false,
          already_checked_in: false,
        };
      }
      if (path.endsWith("/checkins")) {
        return {
          checked_in: true,
          created: true,
          first_name: "Ada",
          committee_person: false,
          links_page: linksPage,
          links_code: "blocked-code",
        };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    renderCheckin();
    await enterEmail();
    expect(await screen.findByText(/Welcome back, Ada/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Check me in/ }));

    expect(await screen.findByRole("heading", { name: "September meeting links" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Agenda/ })).toBeInTheDocument();
  });

  it("shows links with the closed note for a closed meeting", async () => {
    const closed = { ...openMeeting, status: "closed" as const };
    mockApi.mockImplementation(async (path, options) => {
      if (path === meetingPath()) return closed;
      if (path === `${meetingPath()}/links`) {
        expect(options?.headers).toBeUndefined();
        return linksPage;
      }
      throw new Error(`Unexpected path ${path}`);
    });

    renderCheckin();

    expect(await screen.findByRole("heading", { name: "September meeting links" })).toBeInTheDocument();
    expect(screen.getByText("Check-in has closed")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Agenda/ })).toBeInTheDocument();
  });

  it.each([
    ["empty", () => ({})],
    ["error", () => Promise.reject(new Error("Unavailable"))],
  ])("shows today's closed message when closed links are %s", async (_label, linksResult) => {
    const closed = { ...openMeeting, status: "closed" as const };
    mockApi.mockImplementation(async (path) => {
      if (path === meetingPath()) return closed;
      if (path === `${meetingPath()}/links`) return linksResult();
      throw new Error(`Unexpected path ${path}`);
    });

    renderCheckin();

    expect(await screen.findByRole("heading", { name: "Check-in has closed" })).toBeInTheDocument();
    expect(
      screen.getByText("Thanks for being part of the meeting. An organizer can help with a correction."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "September meeting links" })).not.toBeInTheDocument();
  });

  it("shows the draft notice without requesting links", async () => {
    const draft = { ...openMeeting, status: "draft" as const };
    mockApi.mockImplementation(async (path) => {
      if (path === meetingPath()) return draft;
      throw new Error(`Unexpected path ${path}`);
    });

    renderCheckin();

    expect(await screen.findByRole("heading", { name: "Check-in opens soon" })).toBeInTheDocument();
    expect(mockApi).toHaveBeenCalledTimes(1);
    expect(mockApi).not.toHaveBeenCalledWith(expect.stringContaining("/links"), expect.anything());
  });

  it("behaves as before for a meeting without visible links", async () => {
    mockApi.mockImplementation(async (path) => {
      if (path === meetingPath()) return openMeeting;
      if (path.endsWith("/lookup")) return { found: false };
      if (path.endsWith("/profiles")) {
        return {
          checked_in: true,
          created: true,
          first_name: "Ada",
          committee_person: false,
          links_page: null,
          links_code: null,
        };
      }
      throw new Error(`Unexpected path ${path}`);
    });

    renderCheckin();
    await completeNewProfile();

    expect(await screen.findByText(/Thanks for being here, Ada!/)).toBeInTheDocument();
    expect(screen.getByText(/You can close this page\./)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "September meeting links" })).not.toBeInTheDocument();
    expect(window.localStorage.getItem(CODE_KEY)).toBeNull();
  });
});
