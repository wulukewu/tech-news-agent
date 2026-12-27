import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Every app page uses this width, so content does not jump sideways between pages. */
export const PAGE_WIDTH = 'mx-auto w-full max-w-[76rem]';

export function Page({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn(PAGE_WIDTH, 'space-y-5 lg:py-2', className)}>{children}</div>;
}

interface PageHeaderProps {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  back?: { href: string; label: string };
}

export function PageHeader({ title, description, actions, back }: PageHeaderProps) {
  return (
    <div className="space-y-1">
      {back && (
        <Link
          href={back.href}
          className="-ml-1 inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-extrabold leading-tight lg:text-3xl">{title}</h1>
          {description && (
            <p className="mt-1 max-w-[65ch] text-sm text-muted-foreground">{description}</p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

/** One surface holding many rows, instead of a stack of separate cards. */
export const ROW_LIST = 'surface divide-y overflow-hidden rounded-2xl border bg-card';

export function SectionTitle({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="mb-3 text-base font-bold">
      {children}
    </h2>
  );
}
