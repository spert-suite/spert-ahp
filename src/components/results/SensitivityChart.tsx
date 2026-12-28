// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceDot } from 'recharts';
import type { SweepPoint, CrossoverPoint, StructuredItem } from '../../types/ahp';

const LINE_COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6', '#F97316'];

interface SensitivityChartProps {
  sweep: SweepPoint[];
  crossovers: CrossoverPoint[];
  alternatives: StructuredItem[];
  criterionName: string;
}

export default function SensitivityChart({ sweep, crossovers, alternatives, criterionName }: SensitivityChartProps) {
  if (!sweep || sweep.length === 0) return null;

  const data = sweep.map((point) => {
    const entry: Record<string, number> = { t: point.t };
    alternatives.forEach((alt, i) => {
      entry[alt.label] = point.scores[i]!;
    });
    return entry;
  });

  return (
    <div>
      <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">
        Sensitivity: {criterionName}
      </h3>
      <ResponsiveContainer width="100%" height={300}>
        <LineChart data={data} margin={{ left: 10, right: 30 }}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis
            dataKey="t"
            // A number line, not a category axis (v0.21.1). As a category axis of the 101 sweep points, a crossover's
            // exact weight matched no category, so its ReferenceDot was never drawn.
            type="number"
            domain={[0, 1]}
            tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`}
          />
          <YAxis tickFormatter={(v: number) => `${(v * 100).toFixed(0)}%`} />
          <Tooltip
            formatter={(v) => `${(Number(v) * 100).toFixed(1)}%`}
            labelFormatter={(v) => `Weight: ${(Number(v) * 100).toFixed(0)}%`}
          />
          {alternatives.map((alt, i) => (
            <Line
              key={alt.id}
              type="monotone"
              dataKey={alt.label}
              stroke={LINE_COLORS[i % LINE_COLORS.length]}
              dot={false}
              strokeWidth={2}
            />
          ))}
          {crossovers?.map((c, i) => (
            <ReferenceDot
              key={i}
              x={c.t}
              y={c.score}
              r={5}
              fill="#EF4444"
              stroke="white"
              strokeWidth={2}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
      {/* The axis's label (v0.23.9). It is text under the chart, not a recharts label: inside the drawing its lower part was
          cut off, and a long factor name ran off both sides on a phone. The padding centres it under the plot: the chart's
          left margin (10) and Y axis (60), and its right margin (30). */}
      <p className="pl-[70px] pr-[30px] text-center text-xs break-words text-gray-600 dark:text-gray-400">
        Weight of {criterionName}
      </p>
    </div>
  );
}
