import {
  Briefcase,
  Gauge,
  FileCode2,
  LayoutGrid,
  Scale,
  ShieldCheck,
  ScrollText,
  Shapes,
  UserCog,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Action } from "@/lib/permissions";

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  /** Hidden unless the signed-in role may perform this action. */
  requires?: Action;
  external?: boolean;
}

export interface NavSection {
  title: string;
  /** Only shown in development builds. */
  devOnly?: boolean;
  items: NavItem[];
}

/**
 * Primary navigation, organised around the recruiter's work. Only routes that exist are listed:
 * applications and a review queue are planned (docs/scope.md) but have no pages yet, so they are
 * not shown. The pipeline board (F-31) belongs to a job, so it is linked from the job's page. CV review lives inside a candidate, not in the navigation.
 */
export const NAV_SECTIONS: NavSection[] = [
  {
    title: "Workspace",
    items: [
      { title: "Overview", href: "/overview", icon: LayoutGrid },
      { title: "Jobs", href: "/jobs", icon: Briefcase },
      { title: "Candidates", href: "/candidates", icon: Users, requires: "candidate:read" },
      { title: "How scoring works", href: "/how-scoring-works", icon: Gauge },
    ],
  },
  {
    title: "Administration",
    items: [
      { title: "Team", href: "/users", icon: UserCog, requires: "user:manage" },
      { title: "Audit log", href: "/audit", icon: ScrollText, requires: "audit:read" },
      { title: "Fairness", href: "/fairness", icon: Scale, requires: "fairness:read" },
      {
        title: "Data retention",
        href: "/retention",
        icon: ShieldCheck,
        requires: "retention:manage",
      },
    ],
  },
  {
    title: "Developer",
    devOnly: true,
    items: [
      { title: "Components", href: "/dev/components", icon: Shapes },
      {
        title: "API reference",
        href: "http://localhost:8000/docs",
        icon: FileCode2,
        external: true,
      },
    ],
  },
];

/** Labels for path segments, used by the breadcrumbs. Ids and unknown segments are handled there. */
export const SEGMENT_LABELS: Record<string, string> = {
  overview: "Overview",
  jobs: "Jobs",
  new: "New job",
  edit: "Edit",
  candidates: "Candidates",
  shortlist: "Shortlist",
  compare: "Compare",
  review: "CV review",
  users: "Team",
  audit: "Audit log",
  fairness: "Fairness",
  retention: "Data retention",
  "how-scoring-works": "How scoring works",
  dev: "Developer",
  components: "Components",
};
