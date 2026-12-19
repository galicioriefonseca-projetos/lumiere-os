import React, { useMemo, useState } from 'react';
import { Flame, LayoutGrid } from 'lucide-react';
import type { Appointment, Service } from '../../types';
import { timeToMinutes } from '@/lib/availability';
import { resolveAppointmentPrice } from '@/lib/goals';
import { cn, formatBRL } from '@/lib/utils';

interface WeekOccupancyMapProps {
  days: string[]; // segunda a domingo, AAAA-MM-DD
  appointments: Appointment[]; // já filtrados pela tela (profissionais, status, busca)
  professionalsCount: number;
  services: Service[];
  todayStr: string;
  onOpenDay: (ymd: string) => void;
}

const WEEKDAY = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

/**
 * Mapa de ocupação da semana: para cada hora de cada dia, quantas profissionais estão ocupadas.
 * Mostra de relance onde ainda há horário livre para encaixar uma cliente e qual dia está mais cheio.
 */
export function WeekOccupancyMap({ days, appointments, professionalsCount, services, todayStr, onOpenDay }: WeekOccupancyMapProps) {
  const [open, setOpen] = useState(true);

  const data = useMemo(() => {
    const active = appointments.filter((a) => !a.isBlock && a.status !== 'canceled' && a.status !== 'no_show' && days.includes(a.date));
    const blocks = appointments.filter((a) => (a.isBlock || a.status === 'blocked') && days.includes(a.date));
    let minH = 8;
    let maxH = 19;
    for (const a of [...active, ...blocks]) {
      const start = timeToMinutes(a.time);
      const end = start + (Number(a.serviceDuration) || 45);
      minH = Math.min(minH, Math.floor(start / 60));
      maxH = Math.max(maxH, Math.ceil(end / 60) - 1);
    }
    const hours = Array.from({ length: maxH - minH + 1 }, (_, i) => minH + i);
    // Profissionais ocupadas em cada (dia, hora): conta quem tem atendimento ou bloqueio tocando aquela hora.
    const busy = new Map<string, Set<string>>();
    for (const a of [...active, ...blocks]) {
      const start = timeToMinutes(a.time);
      const end = start + (Number(a.serviceDuration) || 45);
      for (const h of hours) {
        if (start < (h + 1) * 60 && end > h * 60) {
          const k = `${a.date}|${h}`;
          if (!busy.has(k)) busy.set(k, new Set());
          busy.get(k)!.add(a.professionalId);
        }
      }
    }
    const perDay = days.map((d) => {
      const list = active.filter((a) => a.date === d);
      return {
        ymd: d,
        count: list.length,
        revenue: list.reduce((s, a) => s + resolveAppointmentPrice(a, services), 0),
        confirmed: list.filter((a) => a.status === 'confirmed' || a.status === 'completed').length,
      };
    });
    const total = perDay.reduce((s, d) => s + d.count, 0);
    const revenue = perDay.reduce((s, d) => s + d.revenue, 0);
    const confirmed = perDay.reduce((s, d) => s + d.confirmed, 0);
    const peak = perDay.reduce((best, d) => (d.count > best.count ? d : best), perDay[0]);
    return { hours, busy, perDay, total, revenue, confirmed, peak };
  }, [appointments, days, services]);

  const cap = Math.max(1, professionalsCount);
  const shade = (n: number) => {
    const pct = n / cap;
    if (n === 0) return 'bg-white';
    if (pct < 0.34) return 'bg-[#F4EBD4]';
    if (pct < 0.67) return 'bg-[#E3C98A]';
    if (pct < 1) return 'bg-[#C9A24A] text-white';
    return 'bg-[#171717] text-[#D4AF37]';
  };
  const fmtDay = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;

  return (
    <div className="border-b border-[#E5E2DC] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#171717]">
          <span><strong className="tabular-nums">{data.total}</strong> agendamentos</span>
          <span className="text-[#8A6D36] font-semibold tabular-nums">{formatBRL(data.revenue)} previstos</span>
          <span className="tabular-nums">
            {data.total ? Math.round((data.confirmed / data.total) * 100) : 0}% confirmados
          </span>
          {data.peak && data.peak.count > 0 && (
            <span className="inline-flex items-center gap-1">
              <Flame className="w-3.5 h-3.5 text-[#B45309]" />
              Mais cheio: {WEEKDAY[days.indexOf(data.peak.ymd)]} {fmtDay(data.peak.ymd)} ({data.peak.count})
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E5E2DC] text-[11px] font-semibold text-[#6B6B6B] hover:bg-[#FAF9F7] cursor-pointer"
        >
          <LayoutGrid className="w-3.5 h-3.5" />
          {open ? 'Esconder mapa de ocupação' : 'Ver mapa de ocupação'}
        </button>
      </div>

      {open && (
        <div className="px-4 pb-4 overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="grid gap-1" style={{ gridTemplateColumns: `48px repeat(${days.length}, minmax(0, 1fr))` }}>
              <div />
              {days.map((d, i) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => onOpenDay(d)}
                  className={cn(
                    'text-center text-[10px] font-semibold uppercase tracking-wider py-1 rounded-md cursor-pointer hover:bg-[#FAF9F7]',
                    d === todayStr ? 'text-[#171717]' : 'text-[#6B6B6B]'
                  )}
                >
                  {WEEKDAY[i]} {fmtDay(d)}
                </button>
              ))}
              {data.hours.map((h) => (
                <React.Fragment key={h}>
                  <div className="text-[10px] text-[#6B6B6B] tabular-nums text-right pr-1 leading-6">{String(h).padStart(2, '0')}h</div>
                  {days.map((d) => {
                    const n = data.busy.get(`${d}|${h}`)?.size || 0;
                    const free = Math.max(0, cap - n);
                    return (
                      <button
                        key={`${d}-${h}`}
                        type="button"
                        onClick={() => onOpenDay(d)}
                        title={`${WEEKDAY[days.indexOf(d)]} ${fmtDay(d)}, ${String(h).padStart(2, '0')}h: ${n} de ${cap} profissionais ocupadas · ${free} livre(s)`}
                        className={cn(
                          'h-6 rounded-md border border-[#E5E2DC] text-[10px] font-semibold tabular-nums cursor-pointer hover:ring-2 hover:ring-[#B89B5E]/50',
                          shade(n)
                        )}
                      >
                        {n > 0 ? `${n}/${cap}` : ''}
                      </button>
                    );
                  })}
                </React.Fragment>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-[#6B6B6B]">
              <span>Profissionais ocupadas por hora:</span>
              <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-white border border-[#E5E2DC]" /> livre</span>
              <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-[#F4EBD4]" /> pouco</span>
              <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-[#E3C98A]" /> metade</span>
              <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-[#C9A24A]" /> quase cheio</span>
              <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-[#171717]" /> lotado</span>
              <span>Toque num horário para abrir o dia.</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
