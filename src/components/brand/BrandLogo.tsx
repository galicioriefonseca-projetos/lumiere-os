import React from 'react';
import { cn } from '@/lib/utils';

interface BrandLogoProps {
  /** light = texto escuro (fundo claro); dark = texto claro (fundo escuro). */
  tone?: 'light' | 'dark';
  size?: 'sm' | 'md' | 'lg';
  showTagline?: boolean;
  className?: string;
}

const SIZES = {
  sm: { icon: 'w-9 h-9 rounded-lg', word: 'text-sm', tag: 'text-[8px]' },
  md: { icon: 'w-11 h-11 rounded-xl', word: 'text-base', tag: 'text-[9px]' },
  lg: { icon: 'w-16 h-16 rounded-2xl', word: 'text-2xl', tag: 'text-[11px]' },
};

/** Logo oficial do LumièreOS: ícone do app + nome "LUMIÈREOS" + "Gestão inteligente". */
export default function BrandLogo({ tone = 'light', size = 'md', showTagline = true, className }: BrandLogoProps) {
  const s = SIZES[size];
  return (
    <span className={cn('inline-flex items-center gap-3', className)}>
      <span
        className={cn('overflow-hidden border border-[#B89B5E]/30 shadow-sm shrink-0', s.icon)}
        style={{ backgroundColor: '#000' }}
      >
        <img src="/pwa-192x192.png" alt="" className="w-full h-full object-cover" />
      </span>
      <span className="flex flex-col">
        <span
          className={cn(
            'font-bold tracking-[0.18em] uppercase leading-none',
            s.word
          )}
          style={{ color: tone === 'dark' ? '#FFFFFF' : '#171717' }}
        >
          Lumière<span className="text-[#C9A45C]">OS</span>
        </span>
        {showTagline && (
          <span
            className={cn(
              'uppercase tracking-[0.18em] mt-1',
              s.tag,
              tone === 'dark' ? 'text-[#C9B791]' : 'text-[#77746D]'
            )}
          >
            Gestão inteligente
          </span>
        )}
      </span>
      <span className="sr-only">LumièreOS</span>
    </span>
  );
}
