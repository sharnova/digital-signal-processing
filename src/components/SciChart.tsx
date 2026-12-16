import React, { useEffect, useRef } from 'react';
import {
  Chart,
  LineController,
  LineElement,
  PointElement,
  BarController,
  BarElement,
  LinearScale,
  LogarithmicScale,
  CategoryScale,
  Tooltip,
  Legend,
  Filler,
  type ChartConfiguration,
  type ChartDataset,
} from 'chart.js';

Chart.register(
  LineController,
  LineElement,
  PointElement,
  BarController,
  BarElement,
  LinearScale,
  LogarithmicScale,
  CategoryScale,
  Tooltip,
  Legend,
  Filler
);

export interface SciChartProps {
  type: 'line' | 'bar';
  labels: (string | number)[];
  datasets: ChartDataset<'line' | 'bar', (number | { x: number; y: number } | null)[]>[];
  xLabel?: string;
  yLabel?: string;
  yMin?: number;
  yMax?: number;
  xType?: 'category' | 'linear';
  heightClass?: string;
  showLegend?: boolean;
  onCanvasReady?: (canvas: HTMLCanvasElement | null) => void;
}

export const SciChart: React.FC<SciChartProps> = ({
  type,
  labels,
  datasets,
  xLabel,
  yLabel,
  yMin,
  yMax,
  xType = 'category',
  heightClass = 'h-64',
  showLegend = true,
  onCanvasReady,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    onCanvasReady?.(canvas);

    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    const config: ChartConfiguration = {
      type,
      data: {
        labels,
        datasets: datasets as ChartDataset[],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: {
          mode: 'index',
          intersect: false,
        },
        plugins: {
          legend: {
            display: showLegend && datasets.length > 1,
            labels: {
              color: '#CBD5E1',
              font: {
                family: "'JetBrains Mono', monospace",
                size: 11,
              },
              boxWidth: 12,
              usePointStyle: true,
            },
          },
          tooltip: {
            backgroundColor: '#0D131F',
            titleColor: '#F8FAFC',
            bodyColor: '#CBD5E1',
            borderColor: '#1E293B',
            borderWidth: 1,
            titleFont: { family: "'JetBrains Mono', monospace", size: 11 },
            bodyFont: { family: "'JetBrains Mono', monospace", size: 11 },
          },
        },
        scales: {
          x: {
            type: xType,
            grid: {
              color: 'rgba(148, 163, 184, 0.08)',
            },
            ticks: {
              color: '#94A3B8',
              maxTicksLimit: 9,
              font: {
                family: "'JetBrains Mono', monospace",
                size: 10,
              },
            },
            title: xLabel
              ? {
                  display: true,
                  text: xLabel,
                  color: '#94A3B8',
                  font: {
                    family: "'JetBrains Mono', monospace",
                    size: 11,
                  },
                }
              : undefined,
          },
          y: {
            min: yMin,
            max: yMax,
            grid: {
              color: 'rgba(148, 163, 184, 0.08)',
            },
            ticks: {
              color: '#94A3B8',
              maxTicksLimit: 7,
              font: {
                family: "'JetBrains Mono', monospace",
                size: 10,
              },
            },
            title: yLabel
              ? {
                  display: true,
                  text: yLabel,
                  color: '#94A3B8',
                  font: {
                    family: "'JetBrains Mono', monospace",
                    size: 11,
                  },
                }
              : undefined,
          },
        },
      },
    };

    chartRef.current = new Chart(canvas, config);

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [type, labels, datasets, xLabel, yLabel, yMin, yMax, xType, showLegend, onCanvasReady]);

  return (
    <div className={`relative w-full ${heightClass}`}>
      <canvas ref={canvasRef} className="w-full h-full cursor-crosshair" />
    </div>
  );
};

export function downloadChartAsPng(
  canvas: HTMLCanvasElement | null,
  filename: string
): void {
  if (!canvas) return;
  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = canvas.width;
  exportCanvas.height = canvas.height;
  const ctx = exportCanvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#0B0F17';
  ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
  ctx.drawImage(canvas, 0, 0);

  const link = document.createElement('a');
  link.download = filename;
  link.href = exportCanvas.toDataURL('image/png');
  link.click();
}
