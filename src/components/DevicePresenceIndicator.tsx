import React from 'react';
import { Monitor, Smartphone, Tablet } from 'lucide-react';
import { DeviceCategory, ResolvedPresence } from '@/lib/devicePresence';

export function DeviceCategoryIcon({
  category,
  className = 'w-3.5 h-3.5',
}: {
  category: DeviceCategory | null;
  className?: string;
}) {
  if (category === 'ipad' || category === 'tablet') {
    return <Tablet className={className} />;
  }
  if (category === 'ios' || category === 'android') {
    return <Smartphone className={className} />;
  }
  return <Monitor className={className} />;
}

interface PresenceSummaryInlineProps {
  resolved: ResolvedPresence;
  theme?: 'light' | 'dark';
  showDetails?: boolean;
}

export function PresenceSummaryInline({
  resolved,
  theme = 'light',
  showDetails = true,
}: PresenceSummaryInlineProps) {
  const isLight = theme === 'light';
  const statusTextColor =
    resolved.status === 'online'
      ? isLight
        ? 'text-emerald-700'
        : 'text-emerald-400'
      : resolved.status === 'recent'
        ? isLight
          ? 'text-[#8A6D36]'
          : 'text-amber-300'
        : isLight
          ? 'text-[#6B6B6B]'
          : 'text-zinc-400';

  const dotColor =
    resolved.status === 'online'
      ? 'bg-emerald-600'
      : resolved.status === 'recent'
        ? 'bg-[#B89B5E]'
        : isLight
          ? 'bg-[#C5C0B6]'
          : 'bg-zinc-600';

  const deviceTextColor = isLight ? 'text-[#55534F]' : 'text-zinc-300';
  const sepColor = isLight ? 'text-[#C5C0B6]' : 'text-zinc-600';

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-tight">
      <span className={`inline-flex items-center gap-1.5 font-medium ${statusTextColor}`}>
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
        <span className="tabular-nums">{resolved.statusLabel}</span>
      </span>

      {resolved.deviceCategory && (
        <>
          <span className={sepColor} aria-hidden="true">
            ·
          </span>
          <span
            className={`inline-flex items-center gap-1 font-medium ${deviceTextColor}`}
            title={resolved.deviceFullLabel}
          >
            <DeviceCategoryIcon
              category={resolved.deviceCategory}
              className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-[#8A6D36]' : 'text-[#D4AF37]'}`}
            />
            <span>{resolved.deviceShortLabel}</span>
            {showDetails && resolved.isPwa && (
              <span className={isLight ? 'text-[#8A6D36]' : 'text-[#D4AF37]'}>(App)</span>
            )}
          </span>
        </>
      )}
    </div>
  );
}
