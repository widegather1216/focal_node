import React from 'react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  Legend,
  type PieSectorDataItem,
  type LegendPayload,
} from 'recharts';
import { Camera, Focus } from 'lucide-react';
import { ChartTooltipProps, GearStatItem } from '../../types/analytics';
import type { SearchFilters } from '../../types/photo';
import {
  buildCameraDrilldownFilter,
  buildLensDrilldownFilter,
  extractChartEntryName,
} from '../../utils/analyticsDrilldown';

interface GearDonutCardProps {
  title: string;
  icon: React.ReactNode;
  items: GearStatItem[];
  colors: string[];
  emptyMessage: string;
  customTooltip: React.ComponentType<ChartTooltipProps>;
  onChartClick: (entry: PieSectorDataItem | LegendPayload, index: number) => void;
}

const GearDonutCard: React.FC<GearDonutCardProps> = ({
  title,
  icon,
  items,
  colors,
  emptyMessage,
  customTooltip: CustomTooltip,
  onChartClick,
}) => (
  <div
    style={{
      backgroundColor: 'var(--bg-card)',
      border: '1px solid var(--border-subtle)',
      borderRadius: '8px',
      padding: '20px',
      display: 'flex',
      flexDirection: 'column',
    }}
  >
    <h3
      style={{
        margin: '0 0 16px 0',
        fontSize: '14px',
        fontWeight: 600,
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        color: 'var(--text-primary)',
        whiteSpace: 'nowrap',
      }}
    >
      {icon}
      <span style={{ whiteSpace: 'nowrap' }}>{title}</span>
    </h3>
    <div style={{ width: '100%', height: '300px' }}>
      {items.length > 0 ? (
        <ResponsiveContainer width="100%" height="100%">
          <PieChart margin={{ top: 10, right: 10, bottom: 10, left: 10 }}>
            <Pie
              data={items}
              cx="50%"
              cy="42%"
              innerRadius={55}
              outerRadius={85}
              paddingAngle={4}
              dataKey="count"
              style={{ cursor: 'pointer' }}
              onClick={onChartClick}
            >
              {items.map((statItem, index) => (
                <Cell
                  key={`cell-${statItem.name}-${index}`}
                  fill={colors[index % colors.length]}
                  style={{ cursor: 'pointer' }}
                />
              ))}
            </Pie>
            <Tooltip content={<CustomTooltip />} />
            <Legend
              layout="horizontal"
              verticalAlign="bottom"
              align="center"
              onClick={onChartClick}
              formatter={(value: string) =>
                value.length > 18 ? `${value.substring(0, 18)}...` : value
              }
              wrapperStyle={{
                fontSize: '11px',
                paddingTop: '16px',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            />
          </PieChart>
        </ResponsiveContainer>
      ) : (
        <div
          style={{
            height: '100%',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            color: 'var(--text-muted)',
            fontSize: '13px',
          }}
        >
          {emptyMessage}
        </div>
      )}
    </div>
  </div>
);

interface GearDonutChartsProps {
  cameras: GearStatItem[];
  lenses: GearStatItem[];
  colors: string[];
  customTooltip: React.ComponentType<ChartTooltipProps>;
  onDrilldown: (filterPatch: Partial<SearchFilters>) => void;
}

export const GearDonutCharts: React.FC<GearDonutChartsProps> = ({
  cameras,
  lenses,
  colors,
  customTooltip,
  onDrilldown,
}) => {
  const triggerDrilldown = (
    entry: PieSectorDataItem | LegendPayload,
    items: readonly GearStatItem[],
    index: number,
    buildFilter: (name: string) => Partial<SearchFilters> | null,
  ) => {
    const label = extractChartEntryName(entry, items, index);
    if (!label) {
      return;
    }
    const filterPatch = buildFilter(label);
    if (filterPatch) {
      onDrilldown(filterPatch);
    }
  };

  const handleCameraClick = (entry: PieSectorDataItem | LegendPayload, index: number) => {
    triggerDrilldown(entry, cameras, index, buildCameraDrilldownFilter);
  };

  const handleLensClick = (entry: PieSectorDataItem | LegendPayload, index: number) => {
    triggerDrilldown(entry, lenses, index, buildLensDrilldownFilter);
  };

  return (
    <>
      <GearDonutCard
        title="카메라 바디 사용 점유율"
        icon={<Camera size={16} color="var(--accent-focal)" style={{ flexShrink: 0 }} />}
        items={cameras}
        colors={colors}
        emptyMessage="카메라 메타데이터가 존재하지 않습니다."
        customTooltip={customTooltip}
        onChartClick={handleCameraClick}
      />
      <GearDonutCard
        title="렌즈 모델 점유율"
        icon={<Focus size={16} color="var(--accent-focal)" style={{ flexShrink: 0 }} />}
        items={lenses}
        colors={colors}
        emptyMessage="렌즈 메타데이터가 존재하지 않습니다."
        customTooltip={customTooltip}
        onChartClick={handleLensClick}
      />
    </>
  );
};
