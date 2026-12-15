import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { LinksPage as LinksPageData } from "./api";
import { LinksPage } from "./LinksPage";

const page: LinksPageData = {
  title: "September meeting links",
  subtitle: "Everything we talked about tonight",
  social_links: [
    { platform: "facebook", url: "https://facebook.com/example" },
    { platform: "instagram", url: "https://instagram.com/example" },
    { platform: "tiktok", url: "https://tiktok.com/@example" },
    { platform: "threads", url: "https://threads.net/@example" },
    { platform: "x", url: "https://x.com/example" },
    { platform: "bluesky", url: "https://bsky.app/profile/example.com" },
    { platform: "website", url: "https://example.com" },
  ],
  links: [
    {
      id: "one",
      title: "Agenda",
      subtitle: "Tonight's order of business",
      url: "https://example.com/agenda",
      icon: "agenda",
    },
    {
      id: "two",
      title: "Email us",
      subtitle: null,
      url: "mailto:info@example.com",
      icon: "email",
    },
    {
      id: "three",
      title: "Mystery link",
      subtitle: null,
      url: "https://example.com/mystery",
      icon: "not-a-real-icon",
    },
  ],
};

describe("LinksPage", () => {
  it("renders the title, subtitle, social icons, and links", () => {
    render(<LinksPage page={page} />);

    expect(screen.getByRole("heading", { name: "September meeting links" })).toBeInTheDocument();
    expect(screen.getByText("Everything we talked about tonight")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Agenda/ })).toBeInTheDocument();
    expect(screen.getByText("Tonight's order of business")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Email us/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Mystery link/ })).toBeInTheDocument();
    expect(screen.queryByText(/Paid for by/)).not.toBeInTheDocument();
  });

  it("opens web links in a new tab but not mailto links", () => {
    render(<LinksPage page={page} />);

    const agenda = screen.getByRole("link", { name: /Agenda/ });
    expect(agenda).toHaveAttribute("href", "https://example.com/agenda");
    expect(agenda).toHaveAttribute("target", "_blank");
    expect(agenda).toHaveAttribute("rel", "noopener noreferrer");

    const mail = screen.getByRole("link", { name: /Email us/ });
    expect(mail).toHaveAttribute("href", "mailto:info@example.com");
    expect(mail).not.toHaveAttribute("target");
  });

  it("uses Link icon for unknown icon names", () => {
    const { container } = render(<LinksPage page={page} />);
    const mystery = screen.getByRole("link", { name: /Mystery link/ });
    const known = screen.getByRole("link", { name: /Agenda/ });

    expect(mystery.querySelector("svg")?.getAttribute("class")).toContain("lucide-link");
    expect(known.querySelector("svg")?.getAttribute("class")).toContain("lucide-clipboard-list");
    expect(container.querySelectorAll("a[href^='http']").length).toBeGreaterThan(0);
  });

  it("gives every social link a screen-reader name and safe external attributes", () => {
    render(<LinksPage page={page} />);

    for (const name of ["Facebook", "Instagram", "TikTok", "Threads", "X", "Bluesky", "Website"]) {
      const link = screen.getByRole("link", { name });
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link.getAttribute("href")).toMatch(/^https:/);
      expect(link).not.toHaveTextContent(/\S/);
    }
  });
});
