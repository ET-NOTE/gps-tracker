import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import {create,act} from 'react-test-renderer';
import {transform} from 'esbuild';
import * as business from '../src/lib/business.js';
import * as businessExport from '../src/lib/businessExport.js';
import * as businessWorkspace from '../src/lib/businessWorkspace.js';
import * as ntsReport from '../src/lib/ntsReport.js';
import * as tripOdometer from '../src/lib/tripOdometer.js';
import * as monthlySummary from '../src/lib/monthlySummary.js';
import * as tripQuality from '../src/lib/tripQuality.js';
import * as tripAssignments from '../src/lib/tripAssignments.js';
import * as incompleteTrips from '../src/lib/incompleteTrips.js';

const fixedNow=Date.parse('2026-11-17T00:00:00Z');
class FixedDate extends Date {constructor(...args){super(...(args.length?args:[fixedNow]));}static now(){return fixedNow;}}
const booking=(id,status,driver_name,vehicle_name,license_plate)=>({id,status,driver_name,vehicle_name,license_plate,
 vehicle_id:id%2?100:101,driver_staff_id:id%2?1:2,purpose:`방문 ${id}`,note:`메모 ${id}`,report_purpose:'business',
 starts_at:`2026-11-${String(17+id).padStart(2,'0')}T00:00:00Z`,ends_at:`2026-11-${String(17+id).padStart(2,'0')}T01:00:00Z`});
const reservations=[booking(1,'planned','김영업','영업 차량','123가4567'),booking(2,'in_progress','이관리','관리 차량','987나6543'),
 booking(3,'completed','김영업','영업 차량','123가4567'),booking(4,'cancelled','김영업','영업 차량','123가4567'),booking(5,'completed','박지원','지원 차량','111다2222')];
const devices=[{id:100,vehicle_name:'영업 차량',car_plate:'123가4567'},{id:101,vehicle_name:'관리 차량',car_plate:'987나6543'}];
const staff=[{id:1,name:'김영업',active:true},{id:2,name:'이관리',active:true},{id:3,name:'지난 사용자',active:false}];
const text=node=>typeof node==='string'||typeof node==='number'?String(node):Array.isArray(node)?node.map(text).join(''):text(node?.children||[]);
const button=(r,label)=>r.root.find(n=>n.type==='button'&&text(n.children).trim()===label);
const rowIds=r=>r.root.findByType('tbody').findAllByType('tr').map(row=>row.findAllByType('button')[0].props['aria-label']);

async function mount(t,{data=reservations,request}={}){
 const state={data,error:null,isLoading:false,confirm:true,cancelError:null};
 const calls={query:[],cancel:[],create:[],update:[],confirm:[],alerts:[],retry:0};
 const storage=new Map();
 const context=vm.createContext({console,Date:FixedDate,localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)}});
 const moduleOf=exports=>new vm.SyntheticModule(Object.keys(exports),function(){for(const [key,value] of Object.entries(exports))this.setExport(key,value);},{context});
 const source=await readFile(new URL('../src/components/CorporatePanel.jsx',import.meta.url),'utf8');
 const code=(await transform(source+'\nexport {ReservationsTab};',{loader:'jsx',jsx:'automatic',format:'esm'})).code;
 const mod=new vm.SourceTextModule(code,{context});
 const noop=()=>null,tag=type=>({children,...props})=>React.createElement(type,props,children);
 const body=tag('section');
 const fixedBusiness = {...business, businessDate:(value=fixedNow)=>business.businessDate(value)};
 const real={'react':React,'react/jsx-runtime':jsx,'../lib/business':fixedBusiness,'../lib/businessExport':businessExport,
  '../lib/businessWorkspace':businessWorkspace,'../lib/ntsReport':ntsReport,'../lib/monthlySummary':monthlySummary,'../lib/tripOdometer':tripOdometer,
  '../lib/tripQuality':tripQuality,'../lib/tripAssignments':tripAssignments,'../lib/incompleteTrips':incompleteTrips};
 await mod.link(name=>{
  if(name==='./business/BusinessDrawer')return moduleOf({default:({title,children,onClose})=>React.createElement('section',{role:'dialog','aria-label':title,onClose},children)});
  if(real[name])return moduleOf(real[name]);
  const exports={default:noop,saveBlob:async()=>({status:'saved'}),api:{},subjectReport:r=>r,subjectScopeNote:'',CompanySubjectMappings:noop,
   corporateAttention:noop,corporateVehicleName:noop,terminalName:noop,missingMaintenance:noop,corporateGroups:[],corporateTabs:[],
   TripEvidence:noop,TripCorrection:noop,TripCorrectionHistory:noop,TripAssignmentModal:noop,TripRulesModal:noop,TripAssignmentHistory:noop,
   FleetAccountScope:noop,useReservationPolicy:()=>({data:{approval_required:false}}),usePurposes:()=>({data:[]}),useFleetAccess:()=>({manage_reports:true,staff_id:1}),staffCanDrive:s=>s.active,
   BusinessWorkspace:noop,BusinessLocation:noop,useBusinessVehicle:noop,BusinessButton:tag('button'),
   BusinessError:({children,onRetry})=>React.createElement('section',{role:'alert'},children,React.createElement('button',{onClick:onRetry},'다시 시도')),
   BusinessEmpty:({title,children})=>React.createElement('section',{},title,children),BusinessSection:body,BusinessMetrics:noop,BusinessTask:noop,BusinessSettings:noop,BusinessVehicles:noop,
   BusinessCompanyInfo:noop,BusinessSubscription:noop,ageString:noop,classifyDevice:noop,deviceBattery:noop,useBusinessClock:noop,useBusinessSubscription:noop,
   alertDialog:args=>calls.alerts.push(args),confirmDialog:async args=>{calls.confirm.push(args);return state.confirm;},StatCard:noop,StatCardGrid:noop,
   FleetAssets:noop,FleetAssetForm:noop,FleetAssetDetail:noop,useFleetAssets:noop,projectFleetAssets:noop,fleetAssetsKey:[],useAssetStats:noop,
   useFleetReservations:params=>{calls.query.push({...params});return {data:state.data,error:state.error,isLoading:state.isLoading,refetch:()=>{calls.retry++;}};},
   useCreateFleetReservation:()=>({mutateAsync:async value=>calls.create.push(JSON.parse(JSON.stringify(value)))}),
   useUpdateFleetReservation:()=>({mutateAsync:async value=>calls.update.push(JSON.parse(JSON.stringify(value)))}),
   useCancelFleetReservation:()=>({mutateAsync:async id=>{if(state.cancelError)throw state.cancelError;calls.cancel.push(id);}}),
   Modal:({children,footer,title,onClose})=>React.createElement('section',{role:'dialog','aria-label':title,onClose},children,React.createElement('footer',{},footer)),
   FormField:body,Input:tag('input'),Select:tag('select'),Textarea:tag('textarea'),Button:tag('button'),SkeletonList:()=>React.createElement('div',{'aria-label':'불러오는 중'}),
   useCorporateInfo:noop,useStaff:()=>({data:staff}),qk:{},useQuery:noop,useQueryClient:noop};
  return moduleOf(exports);
 });
 await mod.evaluate();
 const props={devices,request};let r;
 await act(async()=>{r=create(React.createElement(mod.namespace.ReservationsTab,props));});
 t.after(async()=>{await act(async()=>r.unmount());});
 const rerender=async()=>act(async()=>r.update(React.createElement(mod.namespace.ReservationsTab,props)));
 return {r,state,calls,storage,rerender};
}

test('reservation search, status counts and table rows share the same query scope',async t=>{
 const {r,calls}=await mount(t);
 assert.deepEqual(rowIds(r),['예약 1 상세','예약 2 상세']);
 assert.ok(button(r,'전체 (5)'));assert.ok(button(r,'예정·진행 (2)'));assert.ok(button(r,'완료 (2)'));assert.ok(button(r,'취소 (1)'));
 const scope=calls.query.at(-1);
 await act(async()=>r.root.findByProps({'aria-label':'예약 차량·사용자·주소 검색'}).props.onChange({target:{value:' 김영업 '}}));
 assert.ok(button(r,'전체 (3)'));assert.ok(button(r,'예정·진행 (1)'));assert.ok(button(r,'완료 (1)'));assert.ok(button(r,'취소 (1)'));
 assert.deepEqual(rowIds(r),['예약 1 상세']);
 await act(async()=>button(r,'완료 (1)').props.onClick());
 assert.deepEqual(rowIds(r),['예약 3 상세']);
 await act(async()=>button(r,'전체 (3)').props.onClick());
 assert.equal(rowIds(r).length,3);
 await act(async()=>r.root.findByProps({'aria-label':'예약 차량·사용자·주소 검색'}).props.onChange({target:{value:'987나'}}));
 assert.deepEqual(rowIds(r),['예약 2 상세']);
 assert.deepEqual(calls.query.at(-1),scope,'search and status do not change the date query');
 await act(async()=>r.root.findByProps({'aria-label':'예약 차량·사용자·주소 검색'}).props.onChange({target:{value:'없는 차량'}}));
 assert.equal(rowIds(r).length,0);assert.match(text(r.toJSON()),/검색 결과가 없습니다/);assert.ok(button(r,'전체 (0)'));
});

test('company purpose filters combine with statutory usage and preserve uncategorized and historical rows in both views',async t=>{
 const data=reservations.map((r,i)=>({...r,company_purpose_id:i<2?19:null,company_purpose_name:i<2?'현장 점검':null,report_purpose:i===1?'other':'business'}));
 const {r}=await mount(t,{data});
 const select=(el,value)=>act(async()=>el.props.onChange({target:{value}}));
 const company=r.root.findByProps({'aria-label':'회사 운행목적 필터'});
 const usage=r.root.find(n=>n.type==='label'&&text(n.children).startsWith('운행 용무')).findByType('select');
 assert.match(text(company.children),/현장 점검/);
 await select(company,'19');assert.ok(button(r,'전체 (2)'));
 await select(usage,'business');assert.deepEqual(rowIds(r),['예약 1 상세']);
 await act(async()=>button(r,'캘린더').props.onClick());
 assert.equal(r.root.findAllByProps({className:'corporate-calendar-event'}).length,1);
 await select(company,'none');assert.equal(r.root.findAllByProps({className:'corporate-calendar-event'}).length,3);
});

test('a reservation refresh error hides stale rows and counts in both list and calendar',async t=>{
 const {r,state,calls,rerender}=await mount(t);
 state.error=Error('조회 실패');await rerender();
 assert.equal(r.root.findAllByType('table').length,0);assert.ok(button(r,'전체 (—)'));assert.ok(button(r,'예정·진행 (—)'));
 assert.equal(r.root.findAll(n=>n.type==='button'&&n.props['aria-label']?.includes('상세')).length,0);
 await act(async()=>button(r,'다시 시도').props.onClick());assert.equal(calls.retry,1);
 await act(async()=>button(r,'캘린더').props.onClick());
 assert.equal(r.root.findAllByProps({className:'corporate-calendar-event'}).length,0);
 state.error=null;await rerender();
 assert.ok(r.root.findAllByProps({className:'corporate-calendar-event'}).length>0);
});

test('approval filters distinguish pending and rejected requests and closed requests have no edit or cancel action',async t=>{
 const [pending,rejected]=reservations.slice(0,2).map((r,i)=>({...r,approval_required:true,status:i?'rejected':'pending'}));
 const assigned={...pending,id:3,can_review:true};
 const {r}=await mount(t,{data:[pending,rejected,assigned]});
 await act(async()=>button(r,'승인 대기 (2)').props.onClick());
 assert.deepEqual(rowIds(r),['예약 1 상세','예약 3 상세']);
 await act(async()=>button(r,'내가 승인할 예약 (1)').props.onClick());
 assert.deepEqual(rowIds(r),['예약 3 상세']);
 await act(async()=>button(r,'반려 (1)').props.onClick());
 assert.deepEqual(rowIds(r),['예약 2 상세']);
 await act(async()=>r.root.findByProps({'aria-label':'예약 2 상세'}).props.onClick());
 assert.equal(r.root.findAll(n=>n.type==='button'&&['예약 수정','예약 취소'].includes(text(n.children).trim())).length,0);
});

test('calendar navigation preserves list filters and day selection presets a new booking',async t=>{
 const {r,storage}=await mount(t);
 await act(async()=>button(r,'완료 (2)').props.onClick());assert.equal(rowIds(r).length,2);
 await act(async()=>button(r,'캘린더').props.onClick());
 assert.equal(storage.get('resv_view'),'calendar');
 assert.equal(r.root.findByProps({'aria-label':'예약 조회 월'}).props.value,'2026-11');
 assert.equal(r.root.findAllByProps({className:'corporate-calendar-day'}).length,42);
 assert.equal(r.root.findAllByProps({className:'corporate-calendar-event'}).length,5,'calendar includes every status');
 await act(async()=>r.root.findByProps({'aria-label':'2026-11-20 새 예약'}).props.onClick({currentTarget:{focus(){}}}));
 const dialog=r.root.findByProps({role:'dialog'});
 assert.equal(dialog.props['aria-label'],'새 예약');
 const dateInputs=dialog.findAll(n=>n.type==='input'&&n.props.type==='datetime-local');
 assert.equal(dateInputs[0].props.value,'2026-11-20T09:00');assert.equal(dateInputs[1].props.value,'2026-11-20T10:00');
 await act(async()=>dialog.findByType('footer').findAllByType('button')[0].props.onClick());
 await act(async()=>button(r,'목록').props.onClick());
 assert.equal(storage.get('resv_view'),'list');assert.equal(button(r,'완료 (2)').props['aria-pressed'],true);assert.equal(rowIds(r).length,2);
});

test('calendar overflow lists every matching booking across KST month boundaries and returns from editing',async t=>{
 const endingAtMidnight={...reservations[0],starts_at:'2026-11-29T22:00:00+09:00',ends_at:'2026-11-30T00:00:00+09:00'};
 const bookings=reservations.slice(1,4).map((r,i)=>({...r,starts_at:`2026-11-30T${10+i}:00:00+09:00`,ends_at:'2026-12-01T02:00:00+09:00'}));
 bookings[0].vehicle_name=bookings[0].license_plate;
 const {r,state,rerender,calls}=await mount(t,{data:[endingAtMidnight,...bookings]});
 const press=async node=>act(()=>node.props.onClick({currentTarget:{focus(){}}}));
 await press(button(r,'캘린더'));
 const dates=['2026-11-30','2026-12-01'];
 for(const day of dates){
   const overflow=r.root.findByProps({'aria-label':`${day} 예약 전체 3건 보기`});
   assert.equal(overflow.type,'button');
   assert.equal(text(overflow.children),'+1');
   await press(overflow);
   const dayDialog=r.root.findByProps({'aria-label':`${day} 예약`});
   const actions=dayDialog.findAllByProps({className:'corporate-calendar-booking'});
   assert.equal(actions.length,3);
   for(const [i,r] of bookings.entries()){
     const label=text(actions[i].children);
     assert.ok(label.includes(r.driver_name)&&label.includes(r.vehicle_name)&&label.includes(r.license_plate));
     assert.ok(label.includes(`목적 ${r.purpose}`));
     assert.equal(label.split(r.license_plate).length,2,'the same vehicle identity is announced once');
     assert.ok(label.includes(['진행중','완료','취소'][i]));
   }
   assert.match(text(actions[2].children),day===dates[0]?/12:00 ~ 2026-12-01 02:00/:/2026-11-30 12:00 ~ 02:00/);
   await press(actions[2]);
   const details=r.root.findByProps({'aria-label':'예약 상세'});
   assert.match(text(details.children),/방문 4/);
   await press(button(r,'예약 수정'));
   assert.equal(r.root.findByProps({placeholder:'거래처 방문, 외근...'}).props.value,bookings[2].purpose);
   await act(()=>r.root.findByProps({'aria-label':'예약 편집'}).props.onClose());
   await act(()=>details.props.onClose());
   assert.equal(r.root.findAllByProps({role:'dialog'}).length,1);
   await act(()=>dayDialog.props.onClose());
 }
 assert.equal(r.root.findByProps({'aria-label':'2026-12-01'}).props.disabled,true,'adjacent month dates cannot create new bookings');
 const last=r.root.findByProps({'aria-label':'2026-11-30 예약 전체 3건 보기'});
 await press(last);
 state.data=[bookings[0]];await rerender();
 assert.equal(r.root.findAllByProps({className:'corporate-calendar-booking'}).length,1,'the open list follows refetches');
 assert.equal(calls.create.length,0);
 assert.equal(calls.update.length,0);
});

test('reservation row details save the selected booking and cancellation remains confirmed',async t=>{
 const {r,state,calls}=await mount(t);
 await act(async()=>r.root.findByProps({'aria-label':'예약 1 상세'}).props.onClick());
 const details=r.root.findByProps({'aria-label':'예약 상세'});
 assert.ok(text(details.children).includes('방문 1'));
 assert.equal(calls.update.length,0);
 await act(async()=>button(r,'예약 수정').props.onClick());
 assert.ok(r.root.findByProps({'aria-label':'예약 편집'}));
 assert.equal(r.root.findByProps({placeholder:'거래처 방문, 외근...'}).props.value,'방문 1');
 await act(async()=>r.root.findByProps({placeholder:'거래처 방문, 외근...'}).props.onChange({target:{value:' 수정한 방문 '}}));
 await act(async()=>button(r,'저장').props.onClick());
 await act(()=>details.props.onClose());
 assert.equal(r.root.findAllByProps({role:'dialog'}).length,0);
 assert.equal(calls.update[0].id,1);assert.equal(calls.update[0].body.vehicle_id,100);assert.equal(calls.update[0].body.purpose,'수정한 방문');
 assert.equal(calls.update[0].body.starts_at,reservations[0].starts_at.replace('Z','.000Z'));
 state.confirm=false;await act(async()=>r.root.findByProps({'aria-label':'예약 1 취소'}).props.onClick());
 assert.equal(calls.cancel.length,0);
 state.confirm=true;await act(async()=>r.root.findByProps({'aria-label':'예약 1 취소'}).props.onClick());
 assert.deepEqual(calls.cancel,[1]);assert.equal(calls.confirm.at(-1).danger,true);
 state.cancelError=Error('이미 변경된 예약');await act(async()=>r.root.findByProps({'aria-label':'예약 2 취소'}).props.onClick());
 assert.equal(calls.alerts.at(-1).title,'예약 취소 실패');assert.equal(calls.alerts.at(-1).body,'이미 변경된 예약');
 await act(async()=>button(r,'취소 (1)').props.onClick());
 assert.deepEqual(rowIds(r),['예약 4 상세']);assert.equal(r.root.findAllByProps({'aria-label':'예약 4 취소'}).length,0);
});

test('destination can be searched, edited and cleared while untouched addresses are omitted',async t=>{
 const data=[{...reservations[0],destination_address:'서울 시험로 12'},reservations[1]];
 const {r,calls}=await mount(t,{data});
 const search=r.root.findByProps({'aria-label':'예약 차량·사용자·주소 검색'});
 await act(async()=>search.props.onChange({target:{value:'시험로'}}));
 assert.deepEqual(rowIds(r),['예약 1 상세']);
 const open=async()=>{
   if(!r.root.findAllByProps({'aria-label':'예약 상세'}).length)await act(()=>r.root.findByProps({'aria-label':'예약 1 상세'}).props.onClick());
   await act(()=>button(r,'예약 수정').props.onClick());
 };
 const field=()=>r.root.findByProps({placeholder:'도로명 또는 지번 주소'});
 const save=()=>act(async()=>button(r,'저장').props.onClick());
 await open();assert.equal(field().props.value,'서울 시험로 12');await save();
 assert.ok(!('destination_address' in calls.update.at(-1).body));
 await open();await act(async()=>field().props.onChange({target:{value:' 새 주소 '}}));await save();
 assert.equal(calls.update.at(-1).body.destination_address,'새 주소');
 await open();await act(async()=>field().props.onChange({target:{value:'   '}}));await save();
 assert.equal(calls.update.at(-1).body.destination_address,null);
});

test('usage filter combines with search, counts and calendar including legacy unclassified bookings',async t=>{
 const data=reservations.map((r,i)=>({...r,report_purpose:['business',null,'commute','other',undefined][i]}));
 const {r,calls}=await mount(t,{data});
 const usage=r.root.find(n=>n.type==='label'&&text(n.children).startsWith('운행 용무')).findByType('select');
 const filter=value=>act(()=>usage.props.onChange({target:{value}}));
 const search=r.root.findByProps({'aria-label':'예약 차량·사용자·주소 검색'});
 const scope=calls.query.at(-1);
 await filter('unspecified');
 assert.deepEqual(rowIds(r),['예약 2 상세']);assert.ok(button(r,'전체 (2)'));assert.ok(button(r,'완료 (1)'));
 await act(()=>button(r,'전체 (2)').props.onClick());assert.equal(rowIds(r).length,2);
 await act(()=>search.props.onChange({target:{value:'지원 차량'}}));assert.deepEqual(rowIds(r),['예약 5 상세']);
 await act(()=>search.props.onChange({target:{value:''}}));await filter('other');assert.deepEqual(rowIds(r),['예약 4 상세']);
 await filter('business');assert.deepEqual(rowIds(r),['예약 1 상세']);await filter('commute');assert.deepEqual(rowIds(r),['예약 3 상세']);
 assert.deepEqual(calls.query.at(-1),scope);
 await act(()=>button(r,'캘린더').props.onClick());
 const events=r.root.findAllByProps({className:'corporate-calendar-event'});assert.equal(events.length,1);
 await act(()=>events[0].props.onClick({currentTarget:{focus(){}}}));
 assert.ok(text(r.root.findByProps({'aria-label':'예약 상세'}).children).includes('출퇴근'));
});

test('detail refreshes, protects read-only viewing and keeps the drawer on a failed cancellation',async t=>{
 const {r,state,calls,rerender}=await mount(t);
 await act(()=>r.root.findByProps({'aria-label':'예약 1 상세'}).props.onClick());
 const detail=()=>r.root.findByProps({'aria-label':'예약 상세'});
 state.data=[{...reservations[0],destination_address:'테스트 현장',note:'새 메모'}];await rerender();
 assert.match(text(detail().children),/테스트 현장/);assert.match(text(detail().children),/새 메모/);
 assert.deepEqual([calls.cancel.length,calls.update.length,calls.create.length],[0,0,0]);
 state.confirm=false;await act(async()=>button(r,'예약 취소').props.onClick());assert.ok(detail());assert.equal(calls.cancel.length,0);
 state.confirm=true;state.cancelError=Error('변경됨');await act(async()=>button(r,'예약 취소').props.onClick());
 assert.ok(detail());assert.equal(calls.alerts.at(-1).title,'예약 취소 실패');
 state.cancelError=null;await act(async()=>button(r,'예약 취소').props.onClick());
 assert.deepEqual(calls.cancel,[1]);assert.equal(r.root.findAllByProps({'aria-label':'예약 상세'}).length,0);
 await act(()=>r.root.findByProps({'aria-label':'예약 1 상세'}).props.onClick());
 state.data=[];await rerender();assert.equal(r.root.findAllByProps({'aria-label':'예약 상세'}).length,0);
 await act(()=>button(r,'새 예약').props.onClick());assert.ok(r.root.findByProps({'aria-label':'새 예약'}));
});
