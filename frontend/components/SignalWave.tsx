import { useId } from 'react';
import { cn } from '@/lib/utils';

const LINES = [0, 1, 2, 3, 4, 5, 6];

function wavePath(phase: number): string {
  const points: string[] = [];
  for (let x = 0; x <= 800; x += 8) {
    const swell = Math.sin(x / 47 + phase) * 34 * Math.sin(x / 210 + phase);
    const burst = Math.sin(x / 13 + phase) * 27 * Math.exp(-(((x - 520) / 170) ** 2));
    points.push(`${x} ${(120 + swell + burst).toFixed(1)}`);
  }
  return `M${points.join(' L')}`;
}

const PATHS = LINES.map((i) => wavePath(i * 0.32));

/** Decorative waveform used behind the lead story and the landing hero. */
export function SignalWave({ className }: { className?: string }) {
  const id = useId();

  return (
    <svg
      viewBox="0 0 800 240"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className={cn('pointer-events-none', className)}
    >
      <defs>
        <linearGradient id={id}>
          <stop stopColor="hsl(var(--primary))" />
          <stop offset="1" stopColor="hsl(var(--signal))" />
        </linearGradient>
      </defs>
      {PATHS.map((d, i) => (
        <path
          key={i}
          d={d}
          fill="none"
          stroke={`url(#${id})`}
          strokeWidth="2"
          opacity={0.95 - i * 0.13}
        />
      ))}
    </svg>
  );
}
