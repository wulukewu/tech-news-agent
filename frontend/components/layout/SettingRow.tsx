interface SettingRowProps {
  title: string;
  description?: string;
  children: React.ReactNode;
}

/** What a setting does on the left, its control on the right; stacked on phones */
export function SettingRow({ title, description, children }: SettingRowProps) {
  return (
    <section className="grid gap-x-10 gap-y-3 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] sm:p-5">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
