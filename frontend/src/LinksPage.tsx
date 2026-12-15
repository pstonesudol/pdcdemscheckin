import type { ReactNode, Ref, SVGProps } from "react";
import {
  CalendarDays,
  ClipboardCheck,
  ClipboardList,
  Facebook,
  FileText,
  Globe,
  HeartHandshake,
  Info,
  Instagram,
  Link as LinkIcon,
  Mail,
  MapPin,
  MessageCircle,
  NotebookPen,
  Phone,
  UserPlus,
  Users,
  Video,
  Vote,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { LinksPage as LinksPageData, MeetingLink, SocialLink } from "./api";

export const ICONS: Record<string, LucideIcon> = {
  agenda: ClipboardList,
  minutes: NotebookPen,
  calendar: CalendarDays,
  survey: ClipboardCheck,
  "sign-up": UserPlus,
  donate: HeartHandshake,
  chat: MessageCircle,
  info: Info,
  people: Users,
  vote: Vote,
  map: MapPin,
  video: Video,
  document: FileText,
  email: Mail,
  phone: Phone,
  link: LinkIcon,
};

export const ICON_LABELS: Record<string, string> = {
  agenda: "Agenda",
  minutes: "Minutes",
  calendar: "Calendar",
  survey: "Survey",
  "sign-up": "Sign up",
  donate: "Donate",
  chat: "Chat",
  info: "Info",
  people: "People",
  vote: "Vote",
  map: "Map",
  video: "Video",
  document: "Document",
  email: "Email",
  phone: "Phone",
  link: "Link",
};

function TikTokIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false" {...props}>
      <path d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 1 1-2.59-2.59c.27 0 .53.04.78.12V9.77a5.8 5.8 0 0 0-.78-.05 5.76 5.76 0 1 0 5.76 5.76V9.01a7.37 7.37 0 0 0 4.3 1.38V7.3a4.28 4.28 0 0 1-3.32-1.48Z" />
    </svg>
  );
}

function ThreadsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true" focusable="false" {...props}>
      <path d="M17.7 10.4c-.2-3.1-2.4-5.4-5.7-5.4-4 0-6.6 2.8-6.6 7s2.6 7 6.6 7c3.1 0 5.3-1.6 5.3-3.9 0-2.1-1.6-3.5-4-3.5-1.8 0-3 1-3 2.3 0 1.2.9 2 2.2 2 1.8 0 2.8-1.3 3.2-3.2" />
    </svg>
  );
}

function XIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false" {...props}>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117Z" />
    </svg>
  );
}

function BlueskyIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false" {...props}>
      <path d="M12 10.5C10.8 7.9 7.7 4 5.3 4 3.7 4 3 5.2 3 6.8c0 1.3.6 2.7 1.2 3.9.8 1.6 2.4 2.1 4.2 2.4-1.4.2-2.9.6-3.4 1.7-.5 1.1.2 2.4 1.3 2.9 1.8.8 3.9-.5 5.4-3 .1-.2.2-.4.3-.6.1.2.2.4.3.6 1.5 2.5 3.6 3.8 5.4 3 1.1-.5 1.8-1.8 1.3-2.9-.5-1.1-2-1.5-3.4-1.7 1.8-.3 3.4-.8 4.2-2.4.6-1.2 1.2-2.6 1.2-3.9C21 5.2 20.3 4 18.7 4 16.3 4 13.2 7.9 12 10.5Z" />
    </svg>
  );
}

type SocialIconComponent = (props: SVGProps<SVGSVGElement> & { size?: number }) => ReactNode;

const SOCIAL_ICONS: Record<string, { label: string; Icon: SocialIconComponent }> = {
  facebook: { label: "Facebook", Icon: Facebook },
  instagram: { label: "Instagram", Icon: Instagram },
  tiktok: { label: "TikTok", Icon: TikTokIcon },
  threads: { label: "Threads", Icon: ThreadsIcon },
  x: { label: "X", Icon: XIcon },
  bluesky: { label: "Bluesky", Icon: BlueskyIcon },
  website: { label: "Website", Icon: Globe },
};

function linkTargetProps(url: string): { target?: string; rel?: string } {
  if (url.toLowerCase().startsWith("mailto:")) return {};
  return { target: "_blank", rel: "noopener noreferrer" };
}

function SocialButton({ social }: { social: SocialLink }) {
  const entry = SOCIAL_ICONS[social.platform] ?? SOCIAL_ICONS.website;
  const Icon = entry.Icon;
  return (
    <a
      className="social-button"
      href={social.url}
      aria-label={entry.label}
      {...linkTargetProps(social.url)}
    >
      <Icon size={20} aria-hidden="true" focusable="false" />
    </a>
  );
}

function LinkButton({ link }: { link: MeetingLink }) {
  const Icon = ICONS[link.icon] ?? LinkIcon;
  return (
    <a
      className="link-button"
      href={link.url}
      {...linkTargetProps(link.url)}
    >
      <span className="link-button__icon">
        <Icon size={24} aria-hidden="true" focusable="false" />
      </span>
      <span className="link-button__body">
        <strong>{link.title}</strong>
        {link.subtitle && <span>{link.subtitle}</span>}
      </span>
    </a>
  );
}

export function LinksPage({
  page,
  titleRef,
}: {
  page: LinksPageData;
  titleRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <section className="links-page">
      <h2 className="links-page__title" ref={titleRef} tabIndex={-1}>
        {page.title}
      </h2>
      {page.subtitle && <p className="links-page__subtitle">{page.subtitle}</p>}
      {page.social_links.length > 0 && (
        <div className="links-page__social">
          {page.social_links.map((social) => (
            <SocialButton key={`${social.platform}-${social.url}`} social={social} />
          ))}
        </div>
      )}
      <div className="links-page__list">
        {page.links.map((link) => (
          <LinkButton key={link.id} link={link} />
        ))}
      </div>
    </section>
  );
}
