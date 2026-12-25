/** Something the user should know about a technology they run */
export interface StackAlert {
  kind: 'exploited' | 'eol' | 'eol_soon' | 'release';
  /** Version or CVE number */
  label: string;
  /** YYYY-MM-DD */
  date: string;
  url: string | null;
  /** Of a release: more than a patch */
  major: boolean;
  /** When support ends: the newest versions still supported */
  supported: string[];
  /** Of flaws under attack: the earlier ones in the same product */
  also: string[];
  /** Identifies the alert when marking it as dealt with */
  id: string;
  dismissed: boolean;
}

export interface StackItem {
  /** As the user wrote it, e.g. "Kubernetes 1.36" */
  name: string;
  /** False when no version data exists for this name */
  known: boolean;
  latest: string | null;
  alerts: StackAlert[];
  articles: { id: string; title: string; url: string; point: string | null }[];
}
