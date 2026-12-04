import type { SeatReadState } from './firestoreSchema';

export function seatStatusText(status: SeatReadState | undefined, retryAfter: number, now: number) {
  if (status === 'limited') {
    if (retryAfter > now) {
      const time = new Date(retryAfter).toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul', hour12: false });
      return `예매처 조회 제한 · 한국시간 ${time} 이후 재시도 가능`;
    }
    return '이전 조회가 제한되었습니다. 대기 시간이 지나 다음 조회 결과를 기다립니다.';
  }
  if (status === 'partial') return '일부 구역의 좌석만 확인했습니다.';
  if (status === 'unavailable') return '최근 조회에서 좌석 상태를 확인할 수 없었습니다.';
  return '';
}
