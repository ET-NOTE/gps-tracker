import { useEffect, useState } from 'react';
import { api } from '../api';
import Switch from './ui/Switch';
import Icon from './Icon';

// 렌트카 전용 알림 설정. 단말기 알림은 개인 알림 설정에 그대로 두고, 여기서는 대여 업무 알림만 다룬다.
// 계약·출고·미수금 알림은 아직 발생 기록이 없어 목록에 넣지 않았다.
const rentalAlerts = [
  ['reservation_alert', 'calendar', '차량 예약 알림', '예약 시작·종료 30분 전부터 안내'],
  ['rental_contract_alert', 'file', '계약 등록 알림', '새 계약이 등록되면 한 번 안내'],
  ['rental_dispatch_alert', 'route', '출고 알림', '계약 차량이 출고되어 대여가 시작되면 한 번 안내'],
  ['rental_receivable_alert', 'wallet', '미수금 알림', '청구액보다 수납액이 적은 계약이 생기면 한 번 안내'],
  ['rental_alert', 'clock', '반납 예정 알림', '반납 예정 24시간 전부터 안내'],
  ['rental_overdue_alert', 'clock', '반납 지연 알림', '예정 시간이 지난 미완료 계약을 안내'],
];

export default function RentalNotificationSettings({ onPolicy }) {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saveMsg, setSaveMsg] = useState(null);
  const [loadError, setLoadError] = useState(false);

  async function load() {
    setLoadError(false);
    try { setS(await api.getNotificationSettings()); }
    catch { setLoadError(true); }
  }
  useEffect(() => { load(); }, []);

  async function patch(key, value) {
    if (busy) return;
    const previous = s;
    setS(prev => ({ ...prev, [key]: value }));
    setBusy(true);
    setSaveMsg(null);
    try {
      setS(await api.updateNotificationSettings({ [key]: value }));
      setSaveMsg({ ok: true, text: '저장됨' });
    } catch {
      setS(previous);
      setSaveMsg({ ok: false, text: '저장하지 못해 이전 값으로 되돌렸습니다. 연결을 확인한 뒤 다시 변경해 주세요.' });
    } finally { setBusy(false); }
  }

  if (!s) return <div role="status" style={{ padding: 16 }}>
    {loadError ? <>알림 설정을 불러오지 못했습니다. <button onClick={load}>다시 시도</button></> : '알림 설정을 불러오는 중…'}
  </div>;

  return <fieldset disabled={busy} aria-busy={busy} className="nt-desk" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
    <section className="nt-panel nt-alerts" aria-label="대여 업무 알림"><header><h3>대여 업무 알림</h3><span>변경 즉시 저장</span></header>
      <ul>{rentalAlerts.map(([key, icon, title, description]) => <li key={key}><span className="nt-icon"><Icon name={icon} size={16}/></span>
        <div><strong>{title}</strong><small>{description}</small></div>
        <Switch label={title} checked={s[key] ?? true} onChange={v => patch(key, v)}/></li>)}</ul>
      {onPolicy && <button type="button" className="fleet-notification-policy-link" onClick={onPolicy}>대여 정책에서 반납 알림 기준 변경 <span aria-hidden="true">→</span></button>}
    </section>
    <div role="status" aria-live="polite" className={saveMsg?.ok === false ? 'nt-note is-error' : 'nt-note'}>{busy ? '저장 중…' : saveMsg?.text}</div>
  </fieldset>;
}
