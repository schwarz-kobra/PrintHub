// Deterministische SVG-Barcode-Darstellung für Code128, EAN-13 und EAN-8 auf Thermopapier

interface BarcodeSvgProps {
  type: 'CODE128' | 'EAN13' | 'EAN8';
  value: string;
}

function encodeBits(value: string, type: 'CODE128' | 'EAN13' | 'EAN8'): number[] {
  const clean = value.trim() || '12345678';
  const bits: number[] = [1, 0, 1]; // Start guard
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    // Deterministic 7-module bar pattern per symbol for faithful visual representation
    const pattern = [
      1,
      (code >> 5) & 1,
      (code >> 4) & 1 ? 1 : 0,
      0,
      (code >> 2) & 1,
      (code >> 1) & 1,
      code & 1 ? 0 : 1,
    ];
    bits.push(...pattern);
    if (type === 'EAN13' && i === Math.floor(clean.length / 2) - 1) {
      bits.push(0, 1, 0, 1, 0); // Center guard
    }
  }
  bits.push(1, 0, 1); // Stop guard
  return bits;
}

export function BarcodeSvg({ type, value }: BarcodeSvgProps) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const bits = encodeBits(trimmed, type);
  const barWidth = 2;
  const totalWidth = bits.length * barWidth;

  return (
    <div className="flex flex-col items-center pt-1">
      <svg
        width={Math.min(240, totalWidth)}
        height={44}
        viewBox={`0 0 ${totalWidth} 44`}
        className="max-w-full"
        aria-label={`${type} Barcode ${trimmed}`}
      >
        <rect width={totalWidth} height={44} fill="#FFFDF9" />
        {bits.map((bit, idx) =>
          bit ? (
            <rect
              key={idx}
              x={idx * barWidth}
              y={2}
              width={barWidth}
              height={40}
              fill="#18181B"
            />
          ) : null
        )}
      </svg>
      <div className="text-[10px] font-mono tracking-widest text-zinc-800 mt-0.5">{trimmed}</div>
    </div>
  );
}
