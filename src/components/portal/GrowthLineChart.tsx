import React, { useEffect, useRef, useState } from 'react';
import { formatMetric } from '@/lib/growthReport';

interface Point {
  label: string;
  value: number;
  /** Mês de reorganização do perfil: marcado no gráfico. */
  transition?: boolean;
}

interface Props {
  points: Point[];
  decimals?: number;
  /** Menor é melhor (posição no mapa): o eixo é invertido para "subir" ser melhora. */
  invert?: boolean;
  height?: number;
}

/** Gráfico de linha leve em SVG (imprime bem no PDF e não pesa o portal). */
export default function GrowthLineChart({ points, decimals = 0, invert = false, height = 200 }: Props) {
  // Desenha na largura real do espaço: textos ficam legíveis no celular e o gráfico não estica no computador
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setWidth(Math.max(280, Math.round(el.clientWidth)));
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (points.length < 2) return null;
  const padX = 28;
  const padTop = points.some((p) => p.transition) ? 34 : 24;
  const padBottom = 28;
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number) => padX + (i * (width - padX * 2)) / (points.length - 1);
  const y = (v: number) => {
    const ratio = (v - min) / span;
    const r = invert ? ratio : 1 - ratio;
    return padTop + r * (height - padTop - padBottom);
  };
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const area = `${path} L${x(points.length - 1).toFixed(1)},${height - padBottom} L${x(0).toFixed(1)},${height - padBottom} Z`;
  const showEvery = Math.max(1, Math.ceil(points.length / Math.max(3, Math.floor(width / 90))));

  return (
    <div ref={wrapRef} className="w-full">
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block max-w-full" role="img" aria-label="Evolução mês a mês">
      <defs>
        <linearGradient id="growthArea" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#B89B5E" stopOpacity="0.25" />
          <stop offset="100%" stopColor="#B89B5E" stopOpacity="0" />
        </linearGradient>
      </defs>
      <line x1={padX} x2={width - padX} y1={height - padBottom} y2={height - padBottom} stroke="#E5E2DC" />
      <path d={area} fill="url(#growthArea)" />
      {points.map((p, i) =>
        p.transition ? (
          <g key={`t-${i}`}>
            <line x1={x(i)} x2={x(i)} y1={padTop - 6} y2={height - padBottom} stroke="#D97706" strokeDasharray="4 4" strokeOpacity={0.7} />
            <text x={x(i)} y={padTop - 10} textAnchor="middle" fontSize="10" fontWeight={600} fill="#B45309">
              reorganização
            </text>
          </g>
        ) : null
      )}
      <path d={path} fill="none" stroke="#B89B5E" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) => (
        <g key={`${p.label}-${i}`}>
          <circle cx={x(i)} cy={y(p.value)} r={3.5} fill="#FFFFFF" stroke={p.transition ? '#D97706' : '#8A6D36'} strokeWidth={2} />
          {(i === 0 || i === points.length - 1 || i % showEvery === 0) && (
            <>
              <text x={x(i)} y={y(p.value) - 9} textAnchor="middle" fontSize="11" fontWeight={600} fill="#171717">
                {formatMetric(p.value, decimals)}
              </text>
              <text x={x(i)} y={height - 8} textAnchor="middle" fontSize="10" fill="#77746D">
                {p.label}
              </text>
            </>
          )}
        </g>
      ))}
    </svg>
    </div>
  );
}
