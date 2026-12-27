interface SettingsHeaderProps {
  title: string;
  description: string;
  action?: React.ReactNode;
}

export function SettingsHeader({ title, description, action }: SettingsHeaderProps) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-extrabold leading-tight lg:text-3xl">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}
