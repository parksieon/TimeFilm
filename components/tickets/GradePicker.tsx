'use client';

import type { SeatGrade } from '@/lib/tickets/firestoreSchema';

export function GradePicker({ grades, value, onChange }: {
  grades: SeatGrade[]; value: string[]; onChange: (codes: string[]) => void;
}) {
  const style = (chosen: boolean) => `rounded border px-3 py-1.5 text-sm ${chosen ? 'border-blue-700 bg-blue-700 text-white' : 'border-gray-300 bg-white'}`;
  function toggle(code: string) {
    if (!value.includes(code)) onChange([...value, code]);
    else if (value.length > 1) onChange(value.filter(c => c !== code));
  }
  return (
    <fieldset className="space-y-2">
      <legend className="font-medium text-sm">알림 받을 좌석 등급</legend>
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={!value.length} className={style(!value.length)} onClick={() => onChange([])}>전체 등급</button>
        {grades.map(g => <button key={g.code} type="button" aria-pressed={value.includes(g.code)}
          className={style(value.includes(g.code))} onClick={() => toggle(g.code)}>{g.name}</button>)}
      </div>
      {grades.length === 0 && <p className="text-xs text-gray-600">공식 가격표에서 등급을 확인할 수 없습니다.</p>}
      {value.length > 0 && <p className="text-xs text-gray-600">선택한 블록에서 등급이 확인된 취소표만 알려드립니다.</p>}
    </fieldset>
  );
}
