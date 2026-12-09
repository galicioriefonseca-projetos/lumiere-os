import React from 'react';
import { cn } from '@/lib/utils';

interface SalonLogoProps {
  name?: string | null;
  logoUrl?: string | null;
  size?: number;
  className?: string;
}

/** Logo do salão (white label do salão). Sem logo, mostra a inicial do nome. */
export default function SalonLogo({ name, logoUrl, size = 48, className }: SalonLogoProps) {
  const initial = String(name || '?').trim().charAt(0).toUpperCase() || '?';
  return (
    <span
      className={cn(
        'inline-flex items-center justify-center shrink-0 overflow-hidden rounded-xl border border-[#E5E2DC] bg-white',
        className
      )}
      style={{ width: size, height: size }}
    >
      {logoUrl ? (
        <img src={logoUrl} alt={`Logo ${name || 'do salão'}`} className="w-full h-full object-contain p-1" />
      ) : (
        <span className="font-heading font-semibold text-[#8A6D36]" style={{ fontSize: Math.round(size * 0.42) }}>
          {initial}
        </span>
      )}
    </span>
  );
}
