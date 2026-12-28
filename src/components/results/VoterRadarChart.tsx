// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useEffect, useMemo, useState } from 'react';
import {
  Radar,
  RadarChart as RadarChartBase,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  ResponsiveContainer,
  Legend,
  useChartHeight,
  usePlotArea,
  type BaseTickContentProps,
} from 'recharts';
import type { StructuredItem } from '../../types/ahp';
import type { ProfileInfo } from '../../hooks/useProfiles';
import { voterLabel } from './voterLabel';
import { LABEL_FONT, LABEL_LIFT, LABEL_LINE, layOutLabels, type SpokeLabel } from './radarLabels';
import { textMeasurer } from './measureText';

const VOTER_COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6'];

/**
 * Where the axis ends: the largest priority, rounded up to the next 20%, so that five ticks are whole percentages.
 * The 1e-9 keeps a rounding error (0.6000000000000001) from adding another 20%.
 */
function axisEnd(largest: number): number {
  return Math.min(5, Math.max(1, Math.ceil(largest * 5 - 1e-9))) / 5;
}

/** The chart's height with a legend of one row. Each further row of voters makes it taller, so the radar keeps its place. */
const HEIGHT = 350;
const LEGEND_ROW = 24;
/** recharts' own margin around a chart. */
const MARGIN = 5;
const widthOf = textMeasurer(LABEL_FONT);

/** Reports the legend's height, which only recharts knows. Its Legend declares `onBBoxUpdate`, but 3.10.1 never calls it. */
function LegendHeight({ onChange }: { onChange: (height: number) => void }) {
  const chart = useChartHeight();
  const area = usePlotArea();
  const legend = chart && area ? chart - MARGIN - area.y - area.height : null;
  useEffect(() => {
    if (legend !== null) onChange(legend);
  }, [legend, onChange]);
  return null;
}

/** One factor's name, or its number, at the end of its spoke. */
function SpokeText({ x, y, label }: { x: number; y: number; label: SpokeLabel | undefined }) {
  if (!label) return null;
  // The first line's baseline. 0.71em is the height of a capital letter.
  const more = (label.lines.length - 1) * LABEL_LINE;
  const first = { above: -LABEL_LIFT - more, level: 0.355 * LABEL_FONT - more / 2, below: 0.71 * LABEL_FONT }[label.side];
  return (
    <text x={x} y={y} textAnchor={label.anchor} fontSize={LABEL_FONT} fill="#808080" className="recharts-polar-angle-axis-tick-value">
      {label.lines.map((line, i) => (
        <tspan key={i} x={x} y={y + first + i * LABEL_LINE}>{line}</tspan>
      ))}
    </text>
  );
}

/** One percentage of the scale, upright beside the first factor's spoke. The edge in the page's colour lifts it off the lines. */
function ScaleText({ x, y, payload }: BaseTickContentProps) {
  return (
    <text
      x={Number(x) + 5}
      y={y}
      dy="0.355em"
      fontSize={10}
      strokeWidth={3}
      strokeLinejoin="round"
      paintOrder="stroke"
      className="recharts-polar-radius-axis-tick-value fill-gray-600 stroke-(--sf-page) dark:fill-gray-300"
    >
      {`${(Number(payload.value) * 100).toFixed(0)}%`}
    </text>
  );
}

interface VoterRadarChartProps {
  criteria: StructuredItem[];
  individualPriorities: Record<string, number[]>;
  profileMap: Record<string, ProfileInfo>;
  /** The person viewing the Results tab, whose own entry reads "You" when they have no display name. */
  currentUserId: string;
}

export default function VoterRadarChart({ criteria, individualPriorities, profileMap, currentUserId }: VoterRadarChartProps) {
  const [width, setWidth] = useState<number | null>(null);
  const [legendHeight, setLegendHeight] = useState(LEGEND_ROW);
  const height = HEIGHT + Math.max(0, legendHeight - LEGEND_ROW);
  const layout = useMemo(() => {
    const bottom = HEIGHT - MARGIN - LEGEND_ROW;
    // recharts' own proportion: 80% of the room above the legend.
    const largest = (0.8 * Math.min((width ?? HEIGHT) - 2 * MARGIN, bottom - MARGIN)) / 2;
    const space = width === null ? null : { width, bottom, cx: width / 2, cy: HEIGHT / 2 };
    return layOutLabels((criteria ?? []).map((crit) => crit.label), largest, space, widthOf);
  }, [criteria, width]);

  if (!criteria || !individualPriorities) return null;

  const voterIds = Object.keys(individualPriorities);
  if (voterIds.length === 0) return null;

  const displayNameFor = (userId: string): string =>
    voterLabel(userId, profileMap[userId]?.displayName, currentUserId);

  const data = criteria.map((crit, i) => {
    const point: Record<string, string | number> = { criterion: crit.id };
    voterIds.forEach((userId) => {
      point[userId] = individualPriorities[userId]?.[i] ?? 0;
    });
    return point;
  });
  const end = axisEnd(Math.max(...criteria.flatMap((_, i) => voterIds.map((userId) => individualPriorities[userId]?.[i] ?? 0))));

  return (
    <div>
      <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">Voter Priority Comparison</h3>
      <ResponsiveContainer width="100%" height={height} onResize={setWidth}>
        <RadarChartBase data={data} cy={HEIGHT / 2} outerRadius={layout.radius}>
          <PolarGrid />
          <PolarAngleAxis
            dataKey="criterion"
            tick={({ x, y, index }: BaseTickContentProps) => <SpokeText x={Number(x)} y={Number(y)} label={layout.labels[index]} />}
          />
          <PolarRadiusAxis
            // Along the first factor's spoke, which points straight up. No other angle has a spoke in every radar.
            angle={90}
            domain={[0, end]}
            ticks={[0, 1, 2, 3, 4].map((n) => (n * end) / 4)}
            // Without it recharts rounds the axis's end up to 1, and the outer part of the chart stays empty.
            allowDecimals
            tick={(props: BaseTickContentProps) => <ScaleText {...props} />}
          />
          {voterIds.map((userId, i) => (
            <Radar
              key={userId}
              name={displayNameFor(userId)}
              dataKey={userId}
              stroke={VOTER_COLORS[i % VOTER_COLORS.length]}
              fill={VOTER_COLORS[i % VOTER_COLORS.length]}
              fillOpacity={0.1}
            />
          ))}
          <Legend />
          <LegendHeight onChange={setLegendHeight} />
        </RadarChartBase>
      </ResponsiveContainer>
      {layout.numbered && (
        <ol className="mt-2 space-y-1 text-xs text-gray-600 dark:text-gray-400">
          {criteria.map((crit, i) => (
            <li key={crit.id} className="grid grid-cols-[1.5rem_minmax(0,1fr)]">
              <span className="tabular-nums">{i + 1}. </span>
              <span className="min-w-0 break-words">{crit.label}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
