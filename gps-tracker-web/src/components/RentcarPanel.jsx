import RentalBookingForm from './business/RentalBookingForm';
import { useRentalAssets } from './business/RentalAssets';
import { RentalExtension } from './business/RentalAgreementActions';
import { agreedPrice, priceTotal, rentalInventory } from '../lib/rentalInventory';
import React, { useEffect, useMemo, useState } from 'react';
import Icon from './Icon';
import ExportButtons from './business/ExportButtons';
import RentalWorkspace, { rentalPages } from './business/RentalWorkspace';
import TerminalAlerts from './portal/TerminalAlerts';
import RentalPolicy from './business/RentalPolicy';
import RentalFleet from './business/RentalFleet';
import RentalOffice from './business/RentalOffice';
import RentalWorkflow from './business/RentalWorkflow';
import RentalTeam, {useRentalTeamConfig} from './business/RentalTeam';
import RentalNotificationSettings from './RentalNotificationSettings';
import { BusinessCompanyInfo, BusinessSubscription as SubTab } from './business/BusinessPreferences';
import { TeamServiceUsage } from './business/TeamMockupViews';
import { fleetRequestScope } from '../lib/fleetSession';
import { rentalReport, invoiceReport, rentalPeriod } from '../lib/businessExport';
import { RentalVehicleScope, BusinessButton, BusinessError, BusinessEmpty } from './business/BusinessWorkspace';
import RentalBoard from './business/RentalBoard';
import RentalDispatchWeek from './business/RentalDispatchWeek';
import useCorporatePhone from '../useCorporatePhone';
import { hideOutsideMockup } from '../lib/mockupHidden';
import ReturnDialog from './business/ReturnWizard';
import PhotoGalleryModal from './business/PhotoGalleryModal';
import { useBusinessClock, useRentalOperations, useBusinessSubscription } from './business/useBusinessData';
import { calendarDate, businessDate, rentalSummary, rentalStatus, filterRentals } from '../lib/business';
import { api } from '../api';
import { alertDialog, confirmDialog } from './Dialog';
import { StatCard, StatCardGrid } from './shared/StatCard';
import { Modal, FormField, Button, Pill, SkeletonList, toast } from './ui';
import {
  useRentals, useCreateRental, useUpdateRental, useDeleteRental,
  useHandoffTokens, useIssueHandoffToken, useRevokeHandoffToken, useMe, useCorporateInfo,
  qk,
} from '../state';
import { useQueryClient } from '@tanstack/react-query';
import './business/rental-reference.css';

function RentalCompanySettings({subscription,onSubscription,team,vehicles=[],vehiclesReady=false}) {
  const mockup=!useCorporatePhone()&&hideOutsideMockup;
  const me=useMe();
  const ownScope=fleetRequestScope('/corporate/info').owner==null;
  const info=useCorporateInfo({enabled:ownScope&&team.isSuccess});
  // Rental contract documents use the signed-in rental owner's business profile.
  const ownsProfile=ownScope&&me.data?.id!=null&&me.data.id===info.data?.user_id;
  let profile=<SkeletonList count={2} itemHeight={56}/>;
  if(team.isError||me.isError||info.isError) {
    const failed=[team,me,info].find(query=>query.isError);
    profile=<BusinessError onRetry={failed.refetch}>회사 정보를 불러오지 못했습니다.</BusinessError>;
  } else if(!ownScope||(info.isSuccess&&me.isSuccess&&!ownsProfile)) {
    profile=<BusinessError>현재 렌트카 계정의 회사 정보를 확인할 수 없습니다.</BusinessError>;
  } else if(team.isSuccess&&ownsProfile) {
    const branches=team.data.branches||[];
    profile=mockup
      ? <BusinessCompanyInfo compactEdit caption="렌트카 업무 공간" extraFacts={[['운영 지점',branches.length+'개']]}/>
      : <BusinessCompanyInfo/>;
  }
  const subscriptionPanel=subscription.error
    ? <BusinessError onRetry={subscription.refetch}>이용권 정보를 불러오지 못했습니다.</BusinessError>
    : <SubTab kind="rentcar" sub={subscription.data} onChange={onSubscription}/>;
  if(mockup) {
    // Desktop design: 회사 정보 and 서비스 이용 현황 side by side, as on the corporate company page.
    const staff=team.data?.staff||[], linked=vehicles.filter(v=>v.device_id!=null).length, joined=staff.filter(s=>s.active&&s.joined).length;
    const sub=subscription.data, badge=sub&&<span className={'business-badge '+(sub.active?'info':'')}>{sub.active?'리포트 이용 중':'리포트 미사용'}</span>;
    return <div className="rental-company-settings fleet-company-service rt-mockup"><section aria-label="회사 정보">{profile}</section>
      <section aria-label="서비스 이용 현황"><TeamServiceUsage badge={badge}
        bars={[['등록 차량',linked,vehiclesReady?vehicles.length:null,'대','단말 연결'],['등록 사용자',joined,team.data?staff.length:null,'명','사용 중']]}
        facts={[['연결 단말',vehiclesReady?linked+'대':'—'],['권한 그룹',team.data?(team.data.groups||[]).length+'개':'—']]}/>{subscriptionPanel}</section></div>;
  }
  return <div className="rental-company-settings">{profile}{subscriptionPanel}</div>;
}

function RentcarPanel({ devices = [], onMap, onNavigate, meta, page, onPage, destinations, onManageVehicle, onDevicesChange }) {
  const [localTab, setLocalTab] = useState('fleet');
  const current = onPage ? page : localTab;
  const tab = rentalPages.has(current) ? current : 'fleet';
  const [request, setRequest] = useState(null);
  const subscription = useBusinessSubscription('rentcar');
  const company = useRentalTeamConfig(['vehicles','fleet','reservations','contracts','checkout','active','returns','schedule','service','incidents','settings'].includes(tab));
  const branches = company.data?.branches || [];
  const assets=useRentalAssets();
  const vehicles=useMemo(()=>rentalInventory(assets.data || [],devices),[assets.data,devices]);
  const qc = useQueryClient();
  const phone = useCorporatePhone();
  const setTab = onPage || setLocalTab;
  function visit(id,workId) {setRequest(typeof workId==='number'?{stage:id,workId}:null);setTab(id);}
  function openContracts(value) {
    const stage = value.new ? 'reservations' : value.returning ? 'returns' : value.deviceId || value.status ? 'history' : 'contracts';
    setRequest({...value, stage});setTab(stage);
  }
  useEffect(()=>{if(request && request.stage!==tab)setRequest(null);},[tab,request]);
  const activeRequest = request?.stage === tab ? request : null;
  return <RentalVehicleScope devices={devices} meta={meta} onMap={onMap} onManageVehicle={onManageVehicle} onVehicleAction={d=>openContracts({deviceId:d.id})}>
    <RentalWorkspace page={tab} onTab={visit} devices={vehicles} headerAction={onMap && onNavigate && <TerminalAlerts devices={devices} meta={meta} onDevice={onMap} className="ws-icon pt-alert-trigger"/>}
      onSearchDevice={v=>{setRequest({stage:'vehicles',vehicleId:v.id,searchKey:crypto.randomUUID()});setTab('vehicles');}}
      onNavigate={onNavigate} destinations={destinations}>
      {assets.error && <BusinessError onRetry={assets.refetch}>렌트 차량 목록을 불러오지 못했습니다.</BusinessError>}
      {['fleet','vehicles','service','incidents','devices','live'].includes(tab)&&<RentalFleet key={activeRequest?.searchKey ?? tab} view={tab} devices={devices} vehicles={vehicles} onMap={onMap} onContracts={openContracts} onTab={visit} onNavigate={onNavigate} onDevicesChange={onDevicesChange} branches={branches} initialWorkId={activeRequest?.workId} initialVehicleId={activeRequest?.vehicleId}/>}
      {['reservations','contracts','checkout','active','returns'].includes(tab)&&<RentalWorkflow key={tab} stage={tab} devices={devices} vehicles={vehicles} request={activeRequest} branches={branches} onContracts={openContracts} onWork={visit}/>}
      {tab==='schedule'&&<ScheduleTab devices={devices} vehicles={vehicles} inventoryReady={assets.isSuccess} inventoryError={assets.isError} onContracts={openContracts} branches={branches} onWork={visit}/>}
      {['staff','branches','groups'].includes(tab)&&<RentalTeam key={tab} page={tab} onTab={visit}/>}
      {tab.startsWith('rent-')&&<RentalOffice key={tab} page={tab} devices={vehicles}/>}
      {tab==='history'&&<RentalsTab devices={devices} vehicles={vehicles} request={activeRequest}/>}
      {tab==='policy'&&<RentalPolicy/>}
      {tab==='notifications'&&<RentalNotificationSettings onPolicy={()=>visit('policy')}/>}
      {tab==='settings'&&<RentalCompanySettings subscription={subscription} team={company} vehicles={assets.data||[]} vehiclesReady={assets.isSuccess}
        onSubscription={v=>qc.setQueryData(qk.businessSubscription('rentcar'),v)}/>}
    </RentalWorkspace>
  </RentalVehicleScope>;
}

// (F3) devices lat/lng 만 바뀌면 재렌더 skip — WS location fix 폭주 대응.
export default React.memo(RentcarPanel);

// ═══════════════════════════════════════════════════════
// (2026-07-28 Stage-R2) 반납 캘린더 — 월 그리드에 계약 표시.
// 각 셀: 그 날 진행중이거나 반납 예정인 계약. 반납 날짜 셀은 강조.
// 셀 클릭 → 그 날 preset 신규 계약. 계약 pill 클릭 → 편집.
// ═══════════════════════════════════════════════════════
function ScheduleTab({ devices, vehicles, inventoryReady, inventoryError, onContracts, branches, onWork }) {
  const [mode, setMode] = useState('week');
  const now = useBusinessClock();
  // Desktop design offers the weekly calendar and the dispatch list only.
  const mockup = !useCorporatePhone() && hideOutsideMockup;
  const tabs=<div className="rental-stage-tabs" aria-label="배차 화면">{[['week','주간 캘린더'],['dispatch','배차 목록'],...(mockup?[]:[['board','차량별 배차표'],['month','월간 달력']])].map(([id,label])=><button key={id} type="button" aria-pressed={mode===id} onClick={()=>setMode(id)}>{label}</button>)}</div>;
  if(mode==='week')return <RentalDispatchWeek {...{vehicles,inventoryReady,inventoryError,branches,now,tabs,onWork}} onNew={()=>onContracts({new:true})} onContract={contract=>onContracts({contract})}/>;
  return <div className="business-schedule">
    <div className="rental-workflow-toolbar">{tabs}{mode!=='dispatch'&&<BusinessButton primary icon="plus" onClick={()=>onContracts({new:true})}>예약 등록</BusinessButton>}</div>
    {mode === 'board' ? <RentalBoard devices={vehicles} now={now} onNew={(vehicleId, day) => onContracts({ new: true, vehicleId, day })} onEdit={contract=>onContracts({contract})} /> : mode==='month'?<MonthScheduleTab devices={vehicles} onContracts={onContracts}/>:<RentalWorkflow stage="dispatch" devices={devices} vehicles={vehicles} branches={branches} onContracts={onContracts} onWork={onWork}/>}
  </div>;
}
function MonthScheduleTab({ devices, onContracts }) {
  const [ym, setYm] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [selectedDay, setSelectedDay] = useState(null);

  // (F2-b) useRentals hook — ym 변할 때만 params key 변경 (useMemo 로 identity 안정).
  const scheduleParams = useMemo(() => {
    const [y, m] = ym.split('-').map(Number);
    const start = new Date(y, m - 1, 1);
    const end   = new Date(y, m, 1);
    return {
      from: new Date(start.getTime() - 7 * 86400_000).toISOString(),
      to:   new Date(end.getTime()   + 7 * 86400_000).toISOString(),
    };
  }, [ym]);
  const { data: list = [], isLoading: loading, error: qError, refetch } = useRentals(scheduleParams);
  const error = qError?.message || null;

  // 오늘 반납 예정 (표시 월 내 active + ends_at 오늘)
  const todayReturns = useMemo(() => {
    const t = businessDate();
    return list.filter(c =>
      ['active', 'overdue'].includes(c.status) &&
      businessDate(c.ends_at) === t);
  }, [list]);
  // 표시 월 내 반납 예정 총 건수
  const monthReturns = useMemo(() => {
    return list.filter(c => c.status !== 'cancelled' && businessDate(c.ends_at).slice(0, 7) === ym).length;
  }, [list, ym]);

  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <StatCardGrid>
        <StatCard icon="clock"  label="오늘 반납"     value={qError || loading ? '—' : todayReturns.length} unit="건" tone={todayReturns.length > 0 ? 'primary' : 'default'} />
        <StatCard icon="bar"    label={`${ym} 반납`}  value={qError || loading ? '—' : monthReturns} unit="건" tone="default" />
        <StatCard icon="route"  label="전체 차량"     value={devices?.length ?? 0} unit="대" tone="default" />
      </StatCardGrid>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <input type="month" value={ym} onChange={e => setYm(e.target.value || ym)}
          style={{ ...st.input, width: 140 }} />
        <span style={{ fontSize: 11, color: 'var(--text-3)' }}>
          날짜를 누르면 새 계약을, 계약을 누르면 상세 정보를 열 수 있습니다.
        </span>
      </div>

      {error && <BusinessError onRetry={refetch}>반납 일정을 불러오지 못했습니다.</BusinessError>}
      {loading && !list && <SkeletonList count={3} itemHeight={80} />}

      <RentalCalendar ym={ym} list={list}
        onDayClick={(day) => onContracts({new:true,day})} onMore={setSelectedDay}
        onEventClick={(contract) => onContracts({contract})} />
      {selectedDay&&<Modal open title={selectedDay+' 배차 일정'} onClose={()=>setSelectedDay(null)}><div className="rnt-day-items">
        {list.filter(c=>businessDate(c.starts_at)<=selectedDay&&businessDate(c.ends_at)>=selectedDay).map(c=>
          <BusinessButton key={c.id} onClick={()=>onContracts({contract:c})}>{c.renter_name} · {c.license_plate||c.device_name||'미배차'}</BusinessButton>)}
        <BusinessButton primary onClick={()=>onContracts({new:true,day:selectedDay})}>이 날짜에 예약 등록</BusinessButton>
      </div></Modal>}
    </div>
  );
}

function RentalCalendar({ ym, list, onDayClick, onEventClick, onMore }) {
  const [y, m] = ym.split('-').map(Number);
  const monthStart = new Date(y, m - 1, 1);
  const monthEnd   = new Date(y, m, 0);
  const startDay   = monthStart.getDay();
  const daysInMonth = monthEnd.getDate();
  const todayStr = businessDate();

  const cells = [];
  for (let i = 0; i < startDay; i++) {
    const d = new Date(y, m - 1, i - startDay + 1);
    cells.push({ date: d, currentMonth: false });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ date: new Date(y, m - 1, d), currentMonth: true });
  }
  while (cells.length < 42) {
    const last = cells[cells.length - 1].date;
    cells.push({ date: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1), currentMonth: false });
  }

  function contractsOn(date) {
    const dStr = calendarDate(date);
    return (list || []).filter(c => {
      const s = businessDate(c.starts_at);
      const e = businessDate(c.ends_at);
      return dStr >= s && dStr <= e;
    });
  }
  function isReturnDay(date, c) {
    return calendarDate(date) === businessDate(c.ends_at);
  }

  const DOW = ['일', '월', '화', '수', '목', '금', '토'];

  return (
    <div style={{
      background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 12, padding: 8,
    }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, marginBottom: 4 }}>
        {DOW.map((d, i) => (
          <div key={d} style={{
            fontSize: 11, fontWeight: 700, padding: '6px 2px', textAlign: 'center',
            color: i === 0 ? 'var(--danger)' : i === 6 ? 'var(--primary)' : 'var(--text-2)',
          }}>{d}</div>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
        {cells.map((cell, i) => {
          const dStr = calendarDate(cell.date);
          const dayContracts = contractsOn(cell.date);
          const isToday = dStr === todayStr;
          const dow = cell.date.getDay();
          const hasReturn = dayContracts.some(c => isReturnDay(cell.date, c) && c.status !== 'returned' && c.status !== 'cancelled');
          const MAX_BADGES = 2;
          return (
            <div key={i} style={{
              minHeight: 'clamp(60px, 13vw, 92px)',
              padding: 3,
              minWidth: 0,
              background: isToday
                ? 'color-mix(in srgb, var(--primary) 8%, transparent)'
                : cell.currentMonth ? 'var(--surface)' : 'var(--surface-2)',
              border: hasReturn && cell.currentMonth
                ? '2px solid var(--warning)'
                : '1px solid ' + (isToday ? 'var(--primary)' : 'var(--border)'),
              borderRadius: 6,
              opacity: cell.currentMonth ? 1 : 0.4,
              cursor: cell.currentMonth ? 'pointer' : 'default',
              display: 'flex', flexDirection: 'column', gap: 2,
              overflow: 'hidden',
              position: 'relative',
            }}>
              <button type="button" className="rnt-cal-day" disabled={!cell.currentMonth} aria-label={dStr+' 예약 등록'} onClick={()=>onDayClick(dStr)} style={{
                fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                color: !cell.currentMonth ? 'var(--text-3)'
                     : isToday ? 'var(--primary)'
                     : dow === 0 ? 'var(--danger)'
                     : dow === 6 ? 'var(--primary)'
                     : 'var(--text)',
              }}>
                <span>{cell.date.getDate()}</span>
                {hasReturn && cell.currentMonth && (
                  <span style={{ fontSize: 8, color: 'var(--warning)', fontWeight: 800 }}>반납</span>
                )}
              </button>
              {dayContracts.slice(0, MAX_BADGES).map(c => {
                const s = RENTAL_STATUS[rentalStatus(c)] || RENTAL_STATUS.draft;
                const returnHere = isReturnDay(cell.date, c);
                return (
                  <button type="button" key={c.id} onClick={() => onEventClick(c)} style={{
                    fontSize: 10, fontWeight: 600,
                    padding: '1px 3px', borderRadius: 3,
                    background: s.bg, color: s.color,
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    cursor: 'pointer', border:0,
                    borderLeft: returnHere ? '3px solid var(--warning)' : 'none',
                    minWidth: 0,
                  }} title={`${c.renter_name} · ${c.license_plate || c.device_name || ''} · ${s.label}${returnHere ? ' · 오늘 반납' : ''}`}>
                    {c.license_plate || c.device_name || (c.device_id ? '#'+c.device_id : '미배차')}
                  </button>
                );
              })}
              {dayContracts.length > MAX_BADGES && (
                <button type="button" className="rnt-cal-more" aria-label={dStr+' 일정 '+dayContracts.length+'건 모두 보기'} onClick={()=>onMore(dStr)}>
                  +{dayContracts.length - MAX_BADGES}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// (2026-07-28 Stage-R1) 렌트카 계약 관리 — 실 구현.
// ═══════════════════════════════════════════════════════
const RENTAL_STATUS = {
  draft:     { label: '초안',    color: 'var(--text-3)',  bg: 'var(--surface-2)' },
  active:    { label: '임대중',  color: 'var(--accent)',  bg: 'color-mix(in srgb, var(--accent) 15%, transparent)' },
  returned:  { label: '반납완료', color: 'var(--primary)', bg: 'color-mix(in srgb, var(--primary) 12%, transparent)' },
  overdue:   { label: '연체',    color: 'var(--danger)',  bg: 'color-mix(in srgb, var(--danger) 15%, transparent)' },
  cancelled: { label: '취소',    color: 'var(--text-3)',  bg: 'var(--surface-2)' },
};
const RATE_TYPE_LABEL = { hourly: '시간', daily: '일', monthly: '월' };

export function RentalsTab({ devices, vehicles, request }) {
  const [statusFilter, setStatusFilter] = useState('active');   // active | overdue | returned | all
  const [editing, setEditing] = useState(null);       // null | 'new' | contract
  const [returning, setReturning] = useState(null);   // contract to return
  const [handoff, setHandoff] = useState(null);       // contract for handoff link
  const [photosOf, setPhotosOf] = useState(null);     // contract for photo gallery
  const [rangeMode, setRangeMode] = useState('operations');
  const [from, setFrom] = useState(() => businessDate().slice(0,7)+'-01');
  const [to, setTo] = useState(() => businessDate());
  const rangeValid = rangeMode==='operations' || (!!from && !!to && from<=to);

  const now = useBusinessClock();
  const period = rangeMode==='operations' || !rangeValid ? null : {from:`${from}T00:00:00+09:00`,to:new Date(new Date(`${to}T00:00:00+09:00`).getTime()+86400000).toISOString()};
  const operations = useRentalOperations(now, period, rangeValid);
  const all = rangeMode==='operations' ? operations.data || [] : rentalPeriod(operations.data || [],{from,to,kind:rangeMode});
  const summary = rentalSummary(all, devices, now);
  const [query, setQuery] = useState('');
  const [deviceFilter, setDeviceFilter] = useState('');
  const [exportKind, setExportKind] = useState('contracts');
  useEffect(() => {
    setDeviceFilter(request?.deviceId || '');
    if (request?.new) setEditing('new');
    if (request?.contract) setEditing(request.contract);
    if (request?.returning) setReturning(request.returning);
    if (request?.status) setStatusFilter(request.status);
    else if (request?.deviceId) setStatusFilter('all');
  }, [request]);
  const list = operations.data ? filterRentals(all, { status: statusFilter, deviceId: deviceFilter, query }, now) : null;
  const loading = operations.isLoading;
  const deleteRental = useDeleteRental();
  const activeCount = filterRentals(all, { status: 'active' }, now).length;
  const overdueCount = summary.overdue.length;
  const returnedCount = all.filter(c => c.status === 'returned').length;
  const monthRevenue = summary.revenue;
  const returnToday = summary.todayReturns.length;

  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <StatCardGrid>
        <StatCard icon="route"  label="활성 계약"     value={operations.error || !operations.data ? '—' : activeCount}   unit="건" tone="success" />
        <StatCard icon="clock"  label="오늘 반납"     value={operations.error || !operations.data ? '—' : returnToday}   unit="건" tone={returnToday > 0 ? 'primary' : 'default'} />
        <StatCard icon="warn"   label="연체"          value={operations.error || !operations.data ? '—' : overdueCount}  unit="건" tone={overdueCount > 0 ? 'danger' : 'default'} />
        <StatCard icon="coin"   label="이번달 매출"   value={operations.error || !operations.data ? '—' : monthRevenue.toLocaleString()} unit="원" tone="primary" />
      </StatCardGrid>

      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <FilterChip active={statusFilter==='active'}   onClick={() => setStatusFilter('active')}   label="활성"     count={activeCount} tone="success" />
        <FilterChip active={statusFilter==='overdue'}  onClick={() => setStatusFilter('overdue')}  label="연체"     count={overdueCount} tone="warn" />
        <FilterChip active={statusFilter==='returned'} onClick={() => setStatusFilter('returned')} label="반납완료" count={returnedCount} tone="primary" />
        <FilterChip active={statusFilter==='all'}      onClick={() => setStatusFilter('all')}      label="전체"     count={all.length} />
        <button onClick={() => setEditing('new')} style={{
          marginLeft: 'auto', ...st.btnPrimary,
        }}>
          <Icon name="plus" size={13} /> 새 계약
        </button>
      </div>

      <div className="business-filter-bar">
        <select aria-label="계약 조회 범위" value={rangeMode} onChange={e=>{setRangeMode(e.target.value);setStatusFilter('all');if(e.target.value==='settled')setExportKind('settlements');}} style={st.input}>
          <option value="operations">운영 범위</option><option value="contracts">계약 기간 지정</option><option value="settled">정산 기간 지정</option>
        </select>
        {rangeMode!=='operations' && <><input aria-label="계약 조회 시작일" type="date" value={from} onChange={e=>setFrom(e.target.value)} style={st.input}/><span>~</span><input aria-label="계약 조회 종료일" type="date" value={to} onChange={e=>setTo(e.target.value)} style={st.input}/></>}
        <label className="business-search"><Icon name="filter" size={16}/><input aria-label="계약 검색" placeholder="차량 · 임차인 · 연락처 검색" value={query} onChange={e => setQuery(e.target.value)} /></label>
        <select aria-label="계약 차량 필터" value={deviceFilter} onChange={e => setDeviceFilter(e.target.value)} style={st.input}>
          <option value="">전체 차량</option>{devices.map(d => <option key={d.id} value={d.id}>{d.car_plate || d.license_plate || d.display_name || d.device_uid}</option>)}
        </select>
      </div>
      <p className="business-note">{rangeMode==='operations'?'진행 중인 계약과 이번 달부터 90일 이내 일정 · 이번 달 정산 내역입니다.':`${from} ~ ${to}의 ${rangeMode==='settled'?'정산 완료':'계약 기간과 겹치는'} 내역입니다.`} 요약은 검색·상태 필터와 관계없이 조회 범위 기준으로 집계합니다.</p>
      {!rangeValid && <p role="alert" className="business-export-error">조회 시작일과 종료일을 올바르게 선택해 주세요.</p>}
      <div className="business-export-bar">
        <label>내보낼 자료 <select aria-label="내보낼 자료" value={exportKind} onChange={e=>setExportKind(e.target.value)} style={st.input}>
          <option value="contracts">검색 결과 계약 목록</option><option value="settlements">검색 결과 중 반납 정산</option>
        </select></label>
        <ExportButtons report={list ? rentalReport(list,{settlement:exportKind==='settlements',now,filterText:`조회: ${rangeMode==='operations'?'이번 달 이후 90일 일정·진행 계약·이번 달 정산':`${from} ~ ${to} (${rangeMode==='settled'?'정산일':'계약 기간'} 기준)`} / 상태: ${statusFilter==='all'?'전체':RENTAL_STATUS[statusFilter]?.label || '활성'} / 차량: ${deviceFilter || '전체'} / 검색: ${query || '없음'}`}) : null} disabled={loading || !!operations.error || !rangeValid} />
        <span className="business-note">현재 검색·차량·상태 조건을 적용합니다. 전체 정산은 ‘전체’ 또는 ‘반납완료’를 선택하세요.</span>
      </div>
      {operations.error && <BusinessError onRetry={operations.refetch}>계약 정보를 불러오지 못했습니다. 표시 중인 정보가 있다면 이전 조회 결과입니다.</BusinessError>}
      {loading && !list && <SkeletonList count={4} itemHeight={80} />}
      {list && !operations.error && list.length === 0 && <BusinessEmpty title="조건에 맞는 계약이 없습니다.">검색 조건을 변경하거나 새 계약을 등록해 주세요.</BusinessEmpty>}

      {list && list.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px,100%), 1fr))', gap: 8 }}>
          {list.map(c => <RentalCard key={c.id} c={{ ...c, status: rentalStatus(c, now) }}
            onEdit={() => setEditing(c)}
            onReturn={() => setReturning(c)}
            onHandoff={() => setHandoff(c)}
            onPhotos={() => setPhotosOf(c)}
            onDelete={async () => {
              const ok = await confirmDialog({ title: '계약 삭제', body: '삭제하시겠습니까?', danger: true });
              if (!ok) return;
              try { await deleteRental.mutateAsync(c.id); }
              catch (e) { await alertDialog({ title: '삭제 실패', body: e.message, tone: 'danger' }); }
            }} />)}
        </div>
      )}

      {editing && (
        <RentalDialog init={editing === 'new' ? null : editing} devices={devices} vehicles={vehicles}
          onClose={() => setEditing(null)}
          onSaved={() => setEditing(null)} />
      )}
      {returning && (
        <ReturnDialog contract={returning}
          onClose={() => setReturning(null)}
          onDone={() => setReturning(null)} />
      )}
      {handoff && (
        <HandoffTokenDialog contract={handoff}
          onClose={() => setHandoff(null)} />
      )}
      {photosOf && (
        <PhotoGalleryModal contract={photosOf}
          onClose={() => setPhotosOf(null)} />
      )}
    </div>
  );
}

function RentalCard({ c, onEdit, onReturn, onDelete, onHandoff, onPhotos }) {
  const s = RENTAL_STATUS[rentalStatus(c)] || RENTAL_STATUS.draft;
  const start = new Date(c.starts_at);
  const end   = new Date(c.ends_at);
  const isReturned  = c.status === 'returned' || c.status === 'cancelled';
  const isOverdue   = c.status === 'overdue';
  const daysUntilEnd = Math.ceil((end.getTime() - Date.now()) / 86400_000);
  const fmtDate = d => d.toLocaleDateString('ko-KR', { month: '2-digit', day: '2-digit' });

  return (
    <div style={{
      background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 12, padding: 14, display: 'flex', flexDirection: 'column', gap: 8,
      borderLeft: isOverdue ? '4px solid var(--danger)' : '1px solid var(--border)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{
          fontSize: 10, padding: '3px 8px', borderRadius: 999,
          background: s.bg, color: s.color, fontWeight: 700,
        }}>{s.label}</span>
        <span style={{ fontWeight: 800, fontSize: 14 }}>
          {c.license_plate || c.device_name || '차량 미배정'}
        </span>
        <span style={{ fontSize: 12, color: 'var(--text-2)' }}>{c.renter_name}</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
          {!isReturned && (
            <>
              <button onClick={onHandoff} style={{ ...st.btnGhost, padding: '4px 8px' }} title="임차인 QR/링크 발급">
                <Icon name="link" size={11} />
              </button>
              <button onClick={onReturn} style={{ ...st.btnPrimary, padding: '4px 10px', fontSize: 11 }} title="반납 처리">
                반납
              </button>
            </>
          )}
          <button onClick={onPhotos} style={{ ...st.btnGhost, padding: '4px 8px' }} title="사진 (오도미터/파손/연료)">
            <Icon name="cam" size={11} />
          </button>
          <button onClick={onEdit} style={{ ...st.btnGhost, padding: '4px 8px' }} title="편집">
            <Icon name="edit" size={11} />
          </button>
          <button onClick={onDelete} style={{ ...st.btnGhost, padding: '4px 8px', color: 'var(--danger)' }} title="삭제">
            <Icon name="trash2" size={11} />
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 12, fontSize: 12, color: 'var(--text-2)', flexWrap: 'wrap' }}>
        <span><Icon name="clock" size={11} /> {fmtDate(start)} ~ {fmtDate(end)}</span>
        <span>· {agreedPrice(c) ? '합의 대여료 '+priceTotal(agreedPrice(c)).toLocaleString()+'원' : c.rate_amount_krw.toLocaleString()+'원/'+(RATE_TYPE_LABEL[c.rate_type] || c.rate_type)}</span>
        {c.deposit_krw > 0 && <span>· 보증금 {c.deposit_krw.toLocaleString()}</span>}
        {c.renter_phone && <span>· {c.renter_phone}</span>}
      </div>

      {!isReturned && !isOverdue && daysUntilEnd >= 0 && daysUntilEnd <= 3 && (
        <div style={{
          fontSize: 11, color: 'var(--warning)', fontWeight: 700,
          background: 'color-mix(in srgb, var(--warning) 12%, transparent)',
          padding: '4px 8px', borderRadius: 6,
        }}>
          🔔 {daysUntilEnd === 0 ? '오늘 반납' : `${daysUntilEnd}일 후 반납`}
        </div>
      )}
      {isOverdue && (
        <div style={{
          fontSize: 11, color: 'var(--danger)', fontWeight: 800,
          background: 'color-mix(in srgb, var(--danger) 15%, transparent)',
          padding: '4px 8px', borderRadius: 6,
        }}>
          ⚠ 반납 지연 · {Math.abs(daysUntilEnd)}일 경과
        </div>
      )}
      {c.settled_amount_krw != null && (
        <SettlementSummary c={c} />
      )}
    </div>
  );
}

// (R4) 정산 breakdown 표시 + 청구서 다운로드.
export function SettlementSummary({ c }) {
  const lines = c.settlement_json?.lines || [];
  const refund = c.refund_krw ?? ((c.deposit_krw || 0) - (c.settled_amount_krw || 0));
  return (
    <div style={{
      background: 'var(--surface-2)', borderRadius: 8, padding: 8,
      display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11,
    }}>
      {lines.map((l, i) => (
        <div key={i} style={{ display: 'flex', gap: 6, color: 'var(--text-2)' }}>
          <span style={{ color: 'var(--text-3)', minWidth: 44 }}>
            {({ base:'기본료', over_km:'초과km', late:'지연', extra:'기타' })[l.kind] || l.kind}
          </span>
          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.label}</span>
          <span style={{ fontWeight: 600, color: 'var(--text)' }}>{(l.amount||0).toLocaleString()}</span>
        </div>
      ))}
      <div style={{
        display: 'flex', justifyContent: 'space-between',
        marginTop: 4, paddingTop: 4, borderTop: '1px dashed var(--border)',
        fontWeight: 700, color: 'var(--text)',
      }}>
        <span>소계</span>
        <span style={{ color: 'var(--primary)' }}>{(c.settled_amount_krw || 0).toLocaleString()}원</span>
      </div>
      {c.rental_terms && <><div>대여료 순수납 · {Number(c.settlement_json?.paid_krw || 0).toLocaleString()}원</div><div>별도 보관 보증금 · {Number(c.settlement_json?.held_krw || 0).toLocaleString()}원</div></>}
      {(c.rental_terms || c.deposit_krw > 0) && (
        <div style={{
          display: 'flex', justifyContent: 'space-between',
          fontWeight: 800,
          color: refund >= 0 ? 'var(--accent)' : 'var(--danger)',
        }}>
          <span>{refund >= 0 ? '환급' : '추가청구'}</span>
          <span>{Math.abs(refund).toLocaleString()}원</span>
        </div>
      )}
      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
        <button onClick={() => downloadInvoice(c)} style={{ ...st.btnGhost, fontSize: 10, padding: '4px 8px', flex: 1 }}>
          <Icon name="download" size={10} /> 청구서 XLSX
        </button>
        <ExportButtons report={invoiceReport(c)} pdfOnly />
      </div>
    </div>
  );
}

async function downloadInvoice(c) {
  try {
    const { blob, filename } = await api.rentalInvoiceXlsx(c.id);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click();
    a.remove(); URL.revokeObjectURL(url);
  } catch (e) {
    alertDialog({ title: '청구서 다운로드 실패', body: e.message, tone: 'danger' });
  }
}

// datetime-local 헬퍼
function isoToLocal(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function localToIso(v) { return v ? new Date(v).toISOString() : null; }

export function RentalDialog(props) {
  if (agreedPrice(props.init) && ['active','overdue'].includes(props.init?.status)) return <RentalExtension contract={props.init} onClose={props.onClose} onSaved={props.onSaved}/>;
  return !props.init || props.init.rental_terms ? <RentalBookingForm {...props} /> : <LegacyRentalDialog {...props} />;
}

function LegacyRentalDialog({ init, devices, presetDate, presetDeviceId, onClose, onSaved }) {
  // presetDate 'YYYY-MM-DD' 있으면 그 날 09:00 시작, 다음날 09:00 종료. 없으면 오늘 기준.
  const defaultStart = () => {
    const d = presetDate ? new Date(`${presetDate}T09:00:00`) : new Date();
    d.setHours(9, 0, 0, 0); return d;
  };
  const defaultEnd = () => {
    const d = new Date(defaultStart().getTime() + 86400_000);
    return d;
  };
  const [deviceId, setDeviceId] = useState(init?.device_id ?? presetDeviceId ?? devices?.[0]?.id ?? '');
  const [renterName,   setRenterName]   = useState(init?.renter_name ?? '');
  const [renterPhone,  setRenterPhone]  = useState(init?.renter_phone ?? '');
  const [idLast4,      setIdLast4]      = useState(init?.renter_id_last4 ?? '');
  const [startsAt,     setStartsAt]     = useState(init ? isoToLocal(init.starts_at) : isoToLocal(defaultStart().toISOString()));
  const [endsAt,       setEndsAt]       = useState(init ? isoToLocal(init.ends_at)   : isoToLocal(defaultEnd().toISOString()));
  const [rateType,     setRateType]     = useState(init?.rate_type ?? 'daily');
  const [rateAmount,   setRateAmount]   = useState(init?.rate_amount_krw ?? 0);
  const [includedKm,   setIncludedKm]   = useState(init?.included_km_per_day ?? '');
  const [overKmPrice,  setOverKmPrice]  = useState(init?.over_km_price_krw ?? '');
  const [deposit,      setDeposit]      = useState(init?.deposit_krw ?? 0);
  const [pickupOd,     setPickupOd]     = useState(init?.pickup_odometer_km ?? '');
  const [pickupLoc,    setPickupLoc]    = useState(init?.pickup_location ?? '');
  const [returnLoc,    setReturnLoc]    = useState(init?.return_location ?? '');
  const [status,       setStatus]       = useState(init?.status ?? 'draft');
  const [note,         setNote]         = useState(init?.note ?? '');
  // (F2-b) mutation — 성공 시 자동 invalidate.
  const createMut = useCreateRental();
  const updateMut = useUpdateRental();
  const busy = createMut.isPending || updateMut.isPending;
  const [phoneLookup, setPhoneLookup] = useState(null);   // { blacklisted, entry, visits }

  // (R6) phone 300ms debounce → lookup 재방문/블랙리스트.
  useEffect(() => {
    const p = renterPhone.trim();
    if (!p || p.length < 7) { setPhoneLookup(null); return; }
    let cancelled = false;
    const id = setTimeout(() => {
      api.checkBlacklist(p).then(r => { if (!cancelled) setPhoneLookup(r); })
        .catch(() => { if (!cancelled) setPhoneLookup(null); });
    }, 300);
    return () => { cancelled = true; clearTimeout(id); };
  }, [renterPhone]);

  async function save() {
    if (!deviceId) { alertDialog({ title: '차량 선택 필요', body: '', tone: 'danger' }); return; }
    if (!renterName.trim()) { alertDialog({ title: '임차인 이름 필요', body: '', tone: 'danger' }); return; }
    // (R6) 블랙리스트 block 이면 신규 계약 차단, warn 이면 확인 통과.
    if (phoneLookup?.blacklisted && phoneLookup.entry?.severity === 'block' && !init?.id) {
      await alertDialog({
        title: '⛔ 블랙리스트 차단',
        body: `이 임차인 (${renterPhone}) 은 차단 등록됨: ${phoneLookup.entry.reason}\n임차인 탭에서 해제 후 진행하세요.`,
        tone: 'danger',
      });
      return;
    }
    if (phoneLookup?.blacklisted && phoneLookup.entry?.severity === 'warn' && !init?.id) {
      const ok = await confirmDialog({
        title: '⚠ 블랙리스트 경고',
        body: `이 임차인은 경고 등록됨: ${phoneLookup.entry.reason}\n계속하시겠습니까?`,
        danger: true,
      });
      if (!ok) return;
    }
    const body = {
      device_id: Number(deviceId),
      renter_name: renterName.trim(),
      renter_phone: renterPhone.trim() || null,
      renter_id_last4: idLast4.trim() || null,
      starts_at: localToIso(startsAt),
      ends_at:   localToIso(endsAt),
      rate_type: rateType,
      rate_amount_krw: Number(rateAmount) || 0,
      included_km_per_day: includedKm === '' ? null : Number(includedKm),
      over_km_price_krw:   overKmPrice === '' ? null : Number(overKmPrice),
      deposit_krw: Number(deposit) || 0,
      pickup_odometer_km: pickupOd === '' ? null : Number(pickupOd),
      pickup_location: pickupLoc.trim() || null,
      return_location: returnLoc.trim() || null,
      status,
      note: note.trim() || null,
    };
    try {
      if (init?.id) await updateMut.mutateAsync({ id: init.id, body });
      else          await createMut.mutateAsync(body);
      onSaved();
    } catch (e) {
      alertDialog({ title: '저장 실패', body: e.message, tone: 'danger' });
    }
  }

  return (
    <Modal open onClose={onClose} size="lg" title={init?.id ? '계약 편집' : '새 임대 계약'} footer={<>
      <Button onClick={onClose} disabled={busy} variant="ghost" size="lg" style={{ flex: 1 }}>취소</Button>
      <Button onClick={save} busy={busy} variant="primary" size="lg" style={{ flex: 2 }}>
        {busy ? '저장 중...' : '저장'}
      </Button>
    </>}>
        {/* 차량 + 상태 */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
          <Labeled label="차량">
            <select value={deviceId} onChange={e => setDeviceId(e.target.value)} style={st.input}>
              {(devices || []).map(d => (
                <option key={d.id} value={d.id}>
                  {d.license_plate ? `${d.license_plate} · ` : ''}{d.display_name || d.device_uid}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled label="상태">
            <select value={status} onChange={e => setStatus(e.target.value)} style={st.input}>
              {Object.entries(RENTAL_STATUS).map(([id, meta]) => (
                <option key={id} value={id}>{meta.label}</option>
              ))}
            </select>
          </Labeled>
        </div>

        {/* 임차인 */}
        <div style={{ fontSize: 11, color: 'var(--primary)', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
          임차인 정보
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
          <Labeled label="이름 *"><input value={renterName} onChange={e => setRenterName(e.target.value)} style={st.input} /></Labeled>
          <Labeled label="연락처"><input value={renterPhone} onChange={e => setRenterPhone(e.target.value)} placeholder="010-..." style={st.input} /></Labeled>
          <Labeled label="신분증 뒤 4자리"><input value={idLast4} maxLength={4} onChange={e => setIdLast4(e.target.value.replace(/\D/g, ''))} placeholder="1234" style={st.input} /></Labeled>
        </div>
        {phoneLookup && (phoneLookup.visits > 0 || phoneLookup.blacklisted) && (
          <div style={{
            padding: '8px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
            display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap',
            background: phoneLookup.blacklisted
              ? `color-mix(in srgb, var(--${phoneLookup.entry?.severity === 'block' ? 'danger' : 'warning'}) 12%, transparent)`
              : 'color-mix(in srgb, var(--primary) 10%, transparent)',
            color: phoneLookup.blacklisted
              ? `var(--${phoneLookup.entry?.severity === 'block' ? 'danger' : 'warning'})`
              : 'var(--primary)',
          }}>
            {phoneLookup.blacklisted ? (
              <>
                <span>{phoneLookup.entry.severity === 'block' ? '⛔ 블랙리스트 (차단)' : '⚠ 블랙리스트 (경고)'}</span>
                <span style={{ opacity: 0.8, fontWeight: 500 }}>사유: {phoneLookup.entry.reason}</span>
              </>
            ) : (
              <>
                <Icon name="refresh" size={12} />
                <span>재방문 임차인 · 기존 계약 {phoneLookup.visits}건</span>
              </>
            )}
          </div>
        )}

        {/* 기간 + 인수 오도미터 */}
        <div className="business-datetime-fields">
          <Labeled label="시작"><input type="datetime-local" value={startsAt} onChange={e => setStartsAt(e.target.value)} style={st.input} /></Labeled>
          <Labeled label="종료"><input type="datetime-local" value={endsAt}   onChange={e => setEndsAt(e.target.value)}   style={st.input} /></Labeled>
        </div>
        <Labeled label="인수 오도미터 (km)"><input type="number" value={pickupOd} onChange={e => setPickupOd(e.target.value)} style={st.input} /></Labeled>

        {/* 요금 */}
        <div style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
          요금
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
          <Labeled label="요금 단위">
            <select value={rateType} onChange={e => setRateType(e.target.value)} style={st.input}>
              {Object.entries(RATE_TYPE_LABEL).map(([id, label]) => <option key={id} value={id}>{label} 당</option>)}
            </select>
          </Labeled>
          <Labeled label={`요금 (원/${RATE_TYPE_LABEL[rateType]})`}>
            <input type="number" value={rateAmount} onChange={e => setRateAmount(e.target.value)} style={st.input} />
          </Labeled>
          <Labeled label="보증금 (원)">
            <input type="number" value={deposit} onChange={e => setDeposit(e.target.value)} style={st.input} />
          </Labeled>
          <Labeled label="1일 포함 km (선택)">
            <input type="number" value={includedKm} onChange={e => setIncludedKm(e.target.value)} placeholder="무제한" style={st.input} />
          </Labeled>
          <Labeled label="km 당 초과료 (원)">
            <input type="number" value={overKmPrice} onChange={e => setOverKmPrice(e.target.value)} placeholder="미부과" style={st.input} />
          </Labeled>
        </div>

        {/* 위치 + 메모 */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
          <Labeled label="인수 장소"><input value={pickupLoc} onChange={e => setPickupLoc(e.target.value)} style={st.input} /></Labeled>
          <Labeled label="반납 장소"><input value={returnLoc} onChange={e => setReturnLoc(e.target.value)} style={st.input} /></Labeled>
        </div>
        <Labeled label="메모"><input value={note} onChange={e => setNote(e.target.value)} style={st.input} /></Labeled>

    </Modal>
  );
}

function Labeled({ label, children }) {
  return (
    <div>
      <div style={{ fontSize: 11, color: 'var(--text-2)', marginBottom: 4, fontWeight: 600 }}>{label}</div>
      {children}
    </div>
  );
}

function FilterChip({ active, onClick, label, count, tone = 'default' }) {
  const c = tone === 'success' ? 'var(--accent)' : tone === 'warn' ? 'var(--warning)' : tone === 'primary' ? 'var(--primary)' : 'var(--primary)';
  return (
    <button onClick={onClick} style={{
      padding: '6px 12px', borderRadius: 999,
      background: active ? c : 'var(--surface-2)',
      color: active ? 'white' : 'var(--text-2)',
      border: 'none', cursor: 'pointer',
      fontSize: 12, fontWeight: 700,
      display: 'flex', alignItems: 'center', gap: 6,
    }}>
      {label}
      <span style={{
        fontSize: 10, padding: '1px 6px', borderRadius: 999,
        background: active ? 'rgba(255,255,255,0.25)' : 'var(--surface)',
        color: active ? 'white' : 'var(--text-3)', fontWeight: 700,
      }}>{count}</span>
    </button>
  );
}

const st = {
  wrap:    { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 },
  tabBar:  { display: 'flex', gap: 4, padding: '8px 12px 0', borderBottom: '1px solid var(--border)', overflowX: 'auto', flexShrink: 0 },
  tabBtn:  { display: 'flex', alignItems: 'center', gap: 6, padding: '10px 14px', background: 'transparent', border: 'none', cursor: 'pointer', fontSize: 13, whiteSpace: 'nowrap', transition: 'all .15s' },
  body:    { flex: 1, overflowY: 'auto' },
  card:    { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 16 },
  cardTitle: { fontSize: 13, fontWeight: 700, marginBottom: 12, color: 'var(--text)' },
  muted:   { padding: 16, color: 'var(--text-3)', fontSize: 13 },
  vehicleRow: {
    display: 'flex', alignItems: 'center', gap: 12,
    padding: '10px 12px',
    borderRadius: 10, background: 'var(--surface-2)',
  },
  vehicleIcon: {
    width: 32, height: 32, borderRadius: 8,
    background: 'color-mix(in srgb, var(--primary) 12%, transparent)',
    color: 'var(--primary)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    flexShrink: 0,
  },
  // (Stage-R1) 다이얼로그/폼 재사용 스타일
  input: {
    display: 'block', width: '100%', padding: '8px 10px', boxSizing: 'border-box',
    background: 'var(--surface)', border: '1px solid var(--border)',
    borderRadius: 6, color: 'var(--text)', fontSize: 13,
  },
  btnPrimary: {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
    padding: '8px 14px', background: 'var(--primary)', color: 'white',
    border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 12, fontWeight: 700,
  },
  btnGhost: {
    display: 'inline-flex', alignItems: 'center', gap: 4,
    padding: '6px 10px', fontSize: 11,
    background: 'transparent', color: 'var(--text-2)',
    border: '1px solid var(--border)', borderRadius: 6, cursor: 'pointer',
  },
  modalBackdrop: {
    position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 900,
    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 8,
  },
  modal: {
    background: 'var(--surface)', borderRadius: 14, padding: 16,
    width: '100%', maxWidth: 420, maxHeight: '92vh', overflowY: 'auto',
    display: 'flex', flexDirection: 'column', gap: 10,
    boxSizing: 'border-box',
  },
  modalWide: {
    background: 'var(--surface)', borderRadius: 14, padding: 16,
    width: '100%', maxWidth: 640, maxHeight: '92vh', overflowY: 'auto',
    display: 'flex', flexDirection: 'column', gap: 10,
    boxSizing: 'border-box',
  },
};

// ═══════════════════════════════════════════════════════════════
// (2026-07-28) Stage-R9-a: 임차인 handoff (QR/링크) 발급 다이얼로그.
// ═══════════════════════════════════════════════════════════════
export function HandoffTokenDialog({ contract, onClose }) {
  const [purpose, setPurpose] = useState(contract.status === 'draft' ? 'pickup' : 'pickup');
  // (F2-b) useHandoffTokens + issue/revoke mutations. setTick 제거.
  const { data: tokens } = useHandoffTokens(contract.id);
  const issueMut  = useIssueHandoffToken();
  const revokeMut = useRevokeHandoffToken();
  const busy = issueMut.isPending || revokeMut.isPending;

  const activeToken = useMemo(() => {
    if (!tokens) return null;
    const now = Date.now();
    return tokens.find(t => t.purpose === purpose && !t.used_at && !t.revoked_at
      && new Date(t.expires_at).getTime() > now) || null;
  }, [tokens, purpose]);

  const publicOrigin = (typeof window !== 'undefined')
    ? window.location.origin + (window.location.pathname.includes('/gps-tracker/app/') ? '/gps-tracker/app' : '')
    : '';
  const publicUrl = activeToken ? `${publicOrigin}/handoff/${activeToken.token}` : '';

  async function issue() {
    try { await issueMut.mutateAsync({ contractId: contract.id, purpose, expiresHours: 72 }); }
    catch (e) { await alertDialog({ title: '발급 실패', body: e.message, tone: 'danger' }); }
  }
  async function revoke(id) {
    if (!(await confirmDialog({ title: '링크 취소', body: '이 링크를 취소하시겠습니까?', danger: true }))) return;
    try { await revokeMut.mutateAsync({ tokenId: id, contractId: contract.id }); }
    catch (e) { await alertDialog({ title: '취소 실패', body: e.message, tone: 'danger' }); }
  }
  async function copyLink() {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      toast.success({ title: '링크 복사됨', body: '카톡·문자로 임차인에게 전송하세요.' });
    } catch {
      // fallback
      const ta = document.createElement('textarea');
      ta.value = publicUrl; document.body.appendChild(ta);
      ta.select(); document.execCommand('copy'); ta.remove();
      toast.success({ title: '링크 복사됨', body: '카톡·문자로 임차인에게 전송하세요.' });
    }
  }

  const toneOf = t => t.revoked_at ? 'muted' :
                       t.used_at    ? 'primary' :
                       new Date(t.expires_at).getTime() < Date.now() ? 'muted' : 'success';
  const labelOf = t => t.revoked_at ? '취소' :
                        t.used_at    ? '사용됨' :
                        new Date(t.expires_at).getTime() < Date.now() ? '만료' : '활성';

  return (
    <Modal open onClose={onClose}
      size="md"
      title="임차인 QR / 링크 발급"
      subtitle={`${contract.license_plate || contract.device_name} · ${contract.renter_name}`}
    >
      <div style={{ fontSize: 11, color: 'var(--text-3)', lineHeight: 1.5 }}>
        발급된 링크를 카톡·문자로 전송하면 임차인이 로그인 없이 오도미터 사진 + 서명을 제출합니다.
        제출 시 자동으로 계약이 진행됩니다.
      </div>

      <FormField label="용도">
        <div style={{ display: 'flex', gap: 'var(--space-1)' }}>
          {[
            { v: 'pickup', label: '차량 인수' },
            { v: 'return', label: '차량 반납' },
          ].map(o => (
            <Button key={o.v} onClick={() => setPurpose(o.v)}
              variant={purpose === o.v ? 'primary' : 'ghost'}
              size="sm" full={false}
              style={{ flex: 1 }}
            >{o.label}</Button>
          ))}
        </div>
      </FormField>

      {activeToken ? (
        <div style={{
          padding: 'var(--space-3)', background: 'var(--surface-2)', borderRadius: 'var(--radius-md)',
          display: 'flex', flexDirection: 'column', gap: 'var(--space-2)',
        }}>
          <div style={{ fontSize: 10, color: 'var(--text-3)', fontWeight: 700 }}>활성 링크 · 72시간 유효</div>
          <div style={{
            fontSize: 11, color: 'var(--text)',
            background: 'var(--surface)', border: '1px solid var(--border)',
            padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-sm)',
            wordBreak: 'break-all',
          }}>{publicUrl}</div>
          <div style={{ fontSize: 10, color: 'var(--text-3)' }}>
            만료: {new Date(activeToken.expires_at).toLocaleString('ko-KR')}
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-1)' }}>
            <Button onClick={copyLink} variant="primary" size="sm" style={{ flex: 2 }}
              icon={<Icon name="copy" size={11} />}>링크 복사</Button>
            <Button onClick={() => revoke(activeToken.id)} variant="ghost" size="sm"
              style={{ color: 'var(--danger)' }}>취소</Button>
          </div>
        </div>
      ) : (
        <Button onClick={issue} busy={busy} variant="primary" full>
          {busy ? '발급 중...' : '링크 발급 (72h)'}
        </Button>
      )}

      {tokens && tokens.length > 0 && (
        <div style={{ marginTop: 'var(--space-1)' }}>
          <div style={{ fontSize: 10, color: 'var(--text-3)', fontWeight: 700, marginBottom: 4 }}>발급 이력</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 140, overflowY: 'auto' }}>
            {tokens.map(t => (
              <div key={t.id} style={{
                display: 'flex', gap: 'var(--space-2)', alignItems: 'center', fontSize: 10,
                padding: '4px var(--space-2)', background: 'var(--surface-2)',
                borderRadius: 'var(--radius-xs)',
              }}>
                <Pill tone={toneOf(t)} size="xs">{labelOf(t)}</Pill>
                <span style={{ color: 'var(--text-3)' }}>{t.purpose === 'pickup' ? '인수' : '반납'}</span>
                <span style={{ color: 'var(--text-3)', marginLeft: 'auto' }}>
                  {new Date(t.created_at).toLocaleString('ko-KR', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
