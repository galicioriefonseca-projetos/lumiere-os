import React, { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const WEEK = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

const ymd = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

interface Props {
  value: string[];
  onChange: (dates: string[]) => void;
  today: string;
}

/** Calendário em que se marcam vários dias (toque marca e desmarca). */
export default function MultiDayPicker({ value, onChange, today }: Props) {
  const [view, setView] = useState(() => {
    const [y, m] = today.split('-').map(Number);
    return { y, m: m - 1 };
  });
  const selected = new Set(value);
  const first = new Date(view.y, view.m, 1).getDay();
  const days = new Date(view.y, view.m + 1, 0).getDate();
  const cells: Array<number | null> = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];

  const move = (delta: number) =>
    setView((v) => {
      const m = v.m + delta;
      return { y: v.y + Math.floor(m / 12), m: ((m % 12) + 12) % 12 };
    });

  const toggle = (date: string) => {
    const next = new Set(selected);
    if (next.has(date)) next.delete(date);
    else next.add(date);
    onChange([...next].sort());
  };

  const monthDates = Array.from({ length: days }, (_, i) => ymd(view.y, view.m, i + 1));
  const selectWeekday = (weekday: number) => {
    const dates = monthDates.filter((d) => new Date(`${d}T12:00:00`).getDay() === weekday);
    const allOn = dates.every((d) => selected.has(d));
    const next = new Set(selected);
    dates.forEach((d) => (allOn ? next.delete(d) : next.add(d)));
    onChange([...next].sort());
  };

  return (
    <div className="rounded-xl border border-white/10 bg-black/30 p-3 w-full max-w-xs select-none">
      <div className="flex items-center justify-between mb-2">
        <button type="button" onClick={() => move(-1)} className="p-1 rounded-lg text-[#8FAEA2] hover:text-white hover:bg-white/5 cursor-pointer" aria-label="Mês anterior">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="text-xs font-semibold text-white">{MONTHS[view.m]} de {view.y}</span>
        <button type="button" onClick={() => move(1)} className="p-1 rounded-lg text-[#8FAEA2] hover:text-white hover:bg-white/5 cursor-pointer" aria-label="Próximo mês">
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEK.map((w, i) => (
          <button
            key={i}
            type="button"
            onClick={() => selectWeekday(i)}
            title="Marcar este dia da semana no mês todo"
            className="text-[10px] font-semibold text-[#8FAEA2] hover:text-[#DFC498] py-1 cursor-pointer"
          >
            {w}
          </button>
        ))}
        {cells.map((d, i) => {
          if (!d) return <span key={`e${i}`} />;
          const date = ymd(view.y, view.m, d);
          const on = selected.has(date);
          const isToday = date === today;
          return (
            <button
              key={date}
              type="button"
              onClick={() => toggle(date)}
              className={`h-8 rounded-lg text-xs cursor-pointer transition-colors ${
                on
                  ? 'bg-[#DFC498] text-[#04140F] font-bold'
                  : `text-white hover:bg-white/10 ${isToday ? 'ring-1 ring-[#DFC498]/60' : ''}`
              }`}
            >
              {d}
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between mt-2 text-[11px]">
        <span className="text-[#8FAEA2]">{value.length} dia(s) marcado(s)</span>
        {value.length > 0 && (
          <button type="button" onClick={() => onChange([])} className="text-[#DFC498] hover:underline cursor-pointer">
            Limpar
          </button>
        )}
      </div>
    </div>
  );
}
