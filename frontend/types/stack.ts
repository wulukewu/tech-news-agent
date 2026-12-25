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
