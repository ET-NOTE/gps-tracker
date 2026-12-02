"""Vehicle/SIM separation regression. Synthetic records, private clone only."""
import base64,datetime,hashlib,hmac,io,json,pathlib,sys,time,urllib.error,urllib.parse,urllib.request,uuid,zipfile
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
import psycopg2
envpath,base=sys.argv[1:3]
assert base=='http://127.0.0.1:3042'
env={k:v.strip().strip('"').strip("'") for k,v in (l.split('=',1) for l in pathlib.Path(envpath).read_text().splitlines() if '=' in l and not l.startswith('#'))}
assert urllib.parse.urlsplit(env['DATABASE_URL']).path=='/gps_tracker_dev_prodreview_20261020'
db=psycopg2.connect(env['DATABASE_URL']);db.autocommit=True;cur=db.cursor();users=[];devices=[];run=uuid.uuid4().hex
checks=[]
def sql(q,args=()):
 cur.execute(q,args);return cur.fetchone()[0] if cur.description else None
def jwt(user):
 enc=lambda v:base64.urlsafe_b64encode(json.dumps(v).encode()).rstrip(b'=')
 raw=enc({'alg':'HS256','typ':'JWT'})+b'.'+enc({'sub':str(user),'typ':'access','iat':int(time.time()),'exp':int(time.time())+1800})
 return (raw+b'.'+base64.urlsafe_b64encode(hmac.new(env['JWT_SECRET'].encode(),raw,hashlib.sha256).digest()).rstrip(b'=')).decode()
def call(user,method,path,body=None,expected=200,binary=False,fleet_owner=None):
 data=json.dumps(body).encode() if body is not None else None
 r=urllib.request.Request(base+'/gps-tracker/api/v1'+path,data=data,method=method,headers={'Authorization':'Bearer '+jwt(user),'Content-Type':'application/json'})
 if fleet_owner is not None:r.add_header('X-Fleet-Owner',str(fleet_owner))
 try:
  with urllib.request.urlopen(r,timeout=70) as res:code=res.status;data=res.read()
 except urllib.error.HTTPError as e:code=e.code;data=e.read()
 if expected is None:return code
 assert code==expected,(method,path,code,data[:250])
 return data if binary else json.loads(data)
def upload(user,path,fields,filebytes,mime):
 boundary='fleet-fixture-'+run
 data=b''
 for name,value in fields.items():data+=(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n').encode()
 data+=(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="fixture.png"\r\nContent-Type: {mime}\r\n\r\n').encode()+filebytes+f'\r\n--{boundary}--\r\n'.encode()
 req=urllib.request.Request(base+'/gps-tracker/api/v1'+path,data=data,headers={'Authorization':'Bearer '+jwt(user),'Content-Type':'multipart/form-data; boundary='+boundary})
 with urllib.request.urlopen(req) as res:return json.loads(res.read())

def create(owner,name):return call(owner,'POST','/corporate/vehicles',{'name':name,'enabled':True,'profile':{}})
def connect(owner,v,ids,primary=None,expected=200):return call(owner,'PUT',f"/corporate/vehicles/{v['id']}/bindings",dict(device_ids=ids,primary_device_id=primary,updated_at=v['updated_at']),expected=expected)
def vehicle(owner,id):return call(owner,'GET',f'/corporate/vehicles/{id}')
def check(label,condition=True):assert condition,label;checks.append(label)

def check_company_purposes(owner, other, path, booking):
 catalog='/corporate/trip-purposes'
 fields={'name':'  현장   점검  ','active':True}
 purpose=call(owner,'POST',catalog,fields)
 other_purpose=call(other,'POST',catalog,fields)
 ident=purpose['id']
 item=f'{catalog}/{ident}'
 def remove(record):
  return call(owner,'DELETE',f"{catalog}/{record['id']}?"+urllib.parse.urlencode({'updated_at':record['updated_at']}))
 check('companies have independent normalized names',purpose['name']=='현장 점검' and ident!=other_purpose['id'])
 call(owner,'POST',catalog,fields,409)
 call(owner,'PUT',path,dict(booking,company_purpose_id=other_purpose['id']),400)
 check('catalog uniqueness and company ownership enforced')
 member=sql("INSERT INTO staff(user_id,name,active,access_role) VALUES(%s,'Test member',true,'member') RETURNING id",(owner,))
 sql("INSERT INTO fleet_staff_accounts(owner_id,staff_id,account_id) VALUES(%s,%s,%s)",(owner,member,other))
 shared=call(other,'GET',catalog,fleet_owner=owner)
 check('delegated member reads company names without aggregate counts',
       [p['id'] for p in shared]==[ident] and shared[0]['reservation_count'] is None and shared[0]['trip_count'] is None)
 call(other,'POST',catalog,fields,403,fleet_owner=owner)
 call(other,'PUT',item,dict(fields,updated_at=purpose['updated_at']),403,fleet_owner=owner)
 sql("UPDATE staff SET access_role='admin' WHERE id=%s",(member,))
 edited=call(other,'PUT',item,dict(name='정기 점검',active=True,updated_at=purpose['updated_at']),fleet_owner=owner)
 call(owner,'PUT',item,dict(fields,updated_at=purpose['updated_at']),409)
 check('delegated admin edits while stale updates are rejected',edited['name']=='정기 점검')
 body=dict(booking,report_purpose='business',destination_address='합성 주소')
 linked=call(owner,'PUT',path,dict(body,company_purpose_id=ident))
 check('booking keeps statutory usage and address alongside selected company purpose',
       linked['company_purpose_name']==edited['name'] and linked['report_purpose']=='business' and linked['destination_address']=='합성 주소')
 check('owner sees own aggregate count',call(owner,'GET',catalog)[0]['reservation_count']==1)
 check('delete archives a referenced purpose',remove(edited)['archived'])
 old=call(owner,'PUT',path,body)
 check('older clients preserve disabled purpose',old['company_purpose_id']==ident and old['company_purpose_name']==edited['name'])
 assert call(owner,'PUT',path,dict(body,company_purpose_id=ident))['company_purpose_id']==ident
 cleared=call(owner,'PUT',path,dict(body,company_purpose_id=None))
 check('explicitly clearing the purpose preserves statutory usage',cleared['company_purpose_id'] is None and cleared['report_purpose']=='business')
 call(owner,'PUT',path,dict(body,company_purpose_id=ident),400)
 current=call(owner,'GET',catalog)[0]
 check('inactive purpose cannot be assigned again; unused purpose can be deleted',not remove(current)['archived'] and not call(owner,'GET',catalog))
 sql('DELETE FROM fleet_staff_accounts WHERE owner_id=%s AND staff_id=%s',(owner,member))
 sql('DELETE FROM staff WHERE id=%s',(member,))

def check_booking_approval(owner, other, vehicle, fixture):
 policy='/corporate/reservation-policy'
 bookings='/corporate/vehicle-reservations'
 off=dict(previous=True,approval_required=False)
 on=dict(previous=False,approval_required=True)
 staff_id=sql("INSERT INTO staff(user_id,name,active,access_role,all_vehicles) VALUES(%s,'Approval member',true,'member',true) RETURNING id",(owner,))
 sql("INSERT INTO fleet_staff_accounts(owner_id,staff_id,account_id) VALUES(%s,%s,%s)",(owner,staff_id,other))
 def staff(method,path,body=None,status=200):
  return call(other,method,path,body,status,fleet_owner=owner)
 fields=dict(fixture,vehicle_id=vehicle,driver_staff_id=staff_id,starts_at='2030-01-10T01:00:00Z',ends_at='2030-01-10T02:00:00Z',destination_address='검증 주소',report_purpose='business')
 def action(decision,r,note=''):
  return dict(decision=decision,updated_at=r['updated_at'],note=note)
 check('policy defaults to immediate confirmation',not staff('GET',policy)['approval_required'])
 staff('PUT',policy,on,403)
 assert call(owner,'PUT',policy,on)['approval_required']
 check('only owner changes company policy; other company stays independent',not call(other,'GET',policy)['approval_required'])
 held=staff('POST',bookings,fields)
 item=f"{bookings}/{held['id']}"
 check('member request records actual applicant and reserves vehicle',held['status']=='pending' and held['submitted_by']==other and held['approval_required'])
 call(owner,'POST',bookings,fields,409)
 staff('POST',item+'/review',action('approve',held),403)
 call(other,'GET',item+'/history',expected=404)
 call(owner,'PUT',item,dict(fields,status='planned',updated_at=held['updated_at']),409)
 check('pending blocks overlaps and ordinary edits cannot promote request')
 sql("UPDATE staff SET access_role='admin' WHERE id=%s",(staff_id,))
 staff('POST',item+'/review',action('approve',held),403)
 staff('PUT',policy,off,403)
 check('delegated admin cannot review own application or change owner policy')
 assert not call(owner,'PUT',policy,off)['approval_required']
 call(owner,'POST',item+'/review',action('reject',held,'   '),400)
 approved=call(owner,'POST',item+'/review',action('approve',held,'확인'))
 check('existing request still needs approval after policy switched off',approved['status']=='planned' and approved['destination_address']==fields['destination_address'])
 call(owner,'POST',item+'/review',action('approve',held),409)
 changed=call(owner,'PUT',item,dict(fields,note='방문 시간 확인',status='planned',updated_at=approved['updated_at']))
 check('changing approved booking requests a new decision',changed['status']=='pending' and changed['submitted_by']==owner and changed['report_purpose']=='business')
 call(owner,'POST',item+'/review',action('reject',approved,'오래된 화면'),409)
 call(owner,'DELETE',item,expected=409)
 # The assigned driver is still unable to review even when someone else submitted the revision.
 staff('POST',item+'/review',action('approve',changed),403)
 rejected=call(owner,'POST',item+'/review',action('reject',changed,'일정 조정'))
 hist=staff('GET',item+'/history')
 check('review history retains decisions, actor and rejection reason',rejected['status']=='rejected' and [h['status'] for h in hist]==['rejected','pending','planned','pending'] and hist[0]['note']=='일정 조정' and hist[0]['actor_id']==owner)
 reopened=call(owner,'POST',bookings,fields)
 check('rejected booking frees slot; policy-off booking confirms immediately',reopened['status']=='planned' and not reopened['approval_required'])
 call(owner,'DELETE',bookings+'/'+str(reopened['id']))
 call(owner,'PUT',policy,on)
 unassigned=call(owner,'POST',bookings,dict(fields,driver_staff_id=None))
 second=f"{bookings}/{unassigned['id']}"
 accepted=staff('POST',second+'/review',action('approve',unassigned))
 check('authorized delegated admin approves another applicant',accepted['status']=='planned' and call(owner,'GET',second+'/history')[0]['actor_id']==other)
 call(owner,'DELETE',second+'?'+urllib.parse.urlencode({'updated_at':unassigned['updated_at']}),expected=409)
 call(owner,'DELETE',second+'?'+urllib.parse.urlencode({'updated_at':accepted['updated_at']}))
 replacement=call(owner,'POST',bookings,fields)
 check('versioned cancellation releases the time slot and records cancellation',replacement['status']=='pending' and call(owner,'GET',second+'/history')[0]['status']=='cancelled')
 dept=sql("INSERT INTO fleet_org_items(owner_id,kind,name) VALUES(%s,'department','Approval fixture') RETURNING id",(owner,))
 sql("UPDATE staff SET access_role='department_manager',department_id=%s WHERE id=%s",(dept,staff_id))
 department_booking=call(owner,'POST',bookings,dict(fields,driver_staff_id=None,starts_at='2030-01-11T01:00:00Z',ends_at='2030-01-11T02:00:00Z'))
 decide_url=f"{bookings}/{department_booking['id']}/review"
 staff('POST',decide_url,action('approve',department_booking),403)
 sql('UPDATE fleet_vehicles SET department_id=%s,enabled=false WHERE id=%s',(dept,vehicle))
 staff('POST',decide_url,action('approve',department_booking),409)
 sql('UPDATE fleet_vehicles SET enabled=true WHERE id=%s',(vehicle,))
 check('department manager can approve only an enabled vehicle within the assigned department',staff('POST',decide_url,action('approve',department_booking))['status']=='planned')
 sql('UPDATE fleet_vehicles SET department_id=NULL WHERE id=%s',(vehicle,))
 call(owner,'PUT',policy,off)
 sql('DELETE FROM fleet_staff_accounts WHERE owner_id=%s AND staff_id=%s',(owner,staff_id))

try:
 for label in ('a','b'):
  users.append(sql("INSERT INTO users(email,password_hash,display_name,phone) VALUES(%s,'test-only','Fleet regression','01000000000') RETURNING id",(f'fleet-{run}-{label}@example.invalid',)))
 a,b=users
 for i in range(2):devices.append(sql("INSERT INTO devices(device_uid,owner_id,api_key_hash) VALUES(%s,%s,'') RETURNING id",(f'fleet-{run}-{i}',a)))
 d1,d2=devices
 va=create(a,'독립 차량 A');vb=create(a,'독립 차량 B');foreign=create(b,'다른 계정 차량')
 check('vehicle without SIM',not va['bindings'])
 call(b,'GET',f"/corporate/vehicles/{va['id']}",expected=404)
 connect(b,foreign,[d1],d1,400);check('foreign vehicle and SIM rejected')
 stale=va.copy();va=connect(a,va,[d1,d2],d1)
 check('multiple SIMs with one primary',len(va['bindings'])==2 and sum(x['is_primary'] for x in va['bindings'])==1)
 connect(a,vb,[d1],d1,409);connect(a,stale,[],None,409);check('overlap and stale version rejected')
 va=connect(a,va,[d1,d2],d2)
 history=call(a,'GET',f"/corporate/vehicles/{va['id']}/bindings")
 check('primary change retains periods',len(history)==4 and len([x for x in history if x['ended_at']])==2)
 def binding_row(v,ids,primary):
  return dict(vehicle_id=v['id'],updated_at=v['updated_at'],device_ids=ids,primary_device_id=primary)
 def batch(*rows,expected=200):
  return call(a,'PUT','/corporate/vehicles/bindings/batch',dict(vehicles=list(rows)),expected=expected)
 def get_pair():
  return [vehicle(a,x['id']) for x in (va,vb)]
 def bindings(v):
  return sorted((x['device_id'],x['is_primary']) for x in v['bindings'])
 check('batch is a reviewed write-only route',
       call(a,'GET','/corporate/vehicles/bindings/batch',expected=None)==405)
 batch(binding_row(va,[d1],d1),binding_row(vb,[d1],d1),expected=400)
 batch(binding_row(va,[d1],d1),binding_row(foreign,[],None),expected=404)
 batch(binding_row(va,[d1],d1),binding_row({**vb,'updated_at':'2000-01-01T00:00:00Z'},[d2],d2),expected=409)
 check('invalid duplicate, foreign or stale batch keeps both originals',get_pair()==[va,vb])
 batch(binding_row(va,[d1],d1),binding_row(vb,[d2],d2))
 va,vb=get_pair()
 check('batch split preserves each active primary',bindings(va)==[(d1,True)] and bindings(vb)==[(d2,True)])
 check('unchanged batch leaves both versions and bindings intact',
       batch(binding_row(va,[d1],d1),binding_row(vb,[d2],d2))=={'updated':0} and get_pair()==[va,vb])
 swap=[binding_row(va,[d2],d2),binding_row(vb,[d1],d1)]
 with ThreadPoolExecutor(max_workers=2) as ex:
  statuses=list(ex.map(lambda _:call(a,'PUT','/corporate/vehicles/bindings/batch',{'vehicles':swap},expected=None),range(2)))
 check('two simultaneous batch swaps commit exactly once',sorted(statuses)==[200,409])
 va,vb=get_pair()
 check('both swapped vehicles share one effective timestamp',va['updated_at']==vb['updated_at'] and bindings(va)==[(d2,True)] and bindings(vb)==[(d1,True)])
 for v,departing in ((va,d1),(vb,d2)):
  periods=call(a,'GET',f"/corporate/vehicles/{v['id']}/bindings")
  check(f"departure and arrival meet at same instant for {v['id']}",v['bindings'][0]['started_at']==v['updated_at'] and any(p['device_id']==departing and p['ended_at']==v['updated_at'] for p in periods))
 batch(binding_row(va,[d1],d1),expected=409)
 batch(binding_row(va,[d1,d2],d2),binding_row(vb,[],None))
 va,vb=get_pair()
 check('batch restores original assignments',bindings(va)==[(d1,False),(d2,True)] and not vb['bindings'])
 # Independent booking works without any SIM; competing HTTP writes cannot double book.
 booking=dict(vehicle_id=vb['id'],driver_staff_id=None,starts_at='2027-01-02T01:00:00Z',ends_at='2027-01-02T02:00:00Z',purpose='Synthetic',status='planned')
 with ThreadPoolExecutor(max_workers=2) as ex:statuses=list(ex.map(lambda _:call(a,'POST','/corporate/vehicle-reservations',booking,expected=None),range(2)))
 check('concurrent reservation exclusion',sorted(statuses)==[200,409])
 rows=call(a,'GET','/corporate/vehicle-reservations?from=2027-01-01T00:00:00Z&to=2027-02-01T00:00:00Z')
 r=rows[0];check('booking uses vehicle identity',r['vehicle_id']==vb['id'] and r['device_id'] is None)
 path=f"/corporate/vehicle-reservations/{r['id']}"
 check('existing booking without address reads null',r['destination_address'] is None)
 address='가'*199+'😀'
 assert call(a,'PUT',path,dict(booking,destination_address=' '+address+' '))['destination_address']==address
 assert call(a,'PUT',path,dict(booking,note='legacy edit'))['destination_address']==address
 call(a,'PUT',path,dict(booking,destination_address=address+'나'),400)
 saved_rows=call(a,'GET','/corporate/vehicle-reservations?from=2027-01-01T00:00:00Z&to=2027-02-01T00:00:00Z')
 check('200 Unicode characters survive legacy and rejected edits',next(row for row in saved_rows if row['id']==r['id'])['destination_address']==address)
 other_bookings=call(b,'GET','/corporate/vehicle-reservations?from=2027-01-01T00:00:00Z&to=2027-02-01T00:00:00Z')
 check('other company cannot list booking address',all(row['id']!=r['id'] for row in other_bookings))
 check_company_purposes(a,b,path,booking)
 check_booking_approval(a,b,vb['id'],booking)
 extra=call(a,'POST','/corporate/vehicle-reservations',dict(booking,vehicle_id=va['id'],destination_address=' 테스트 도로 10 '))
 check('new booking stores trimmed address',extra['destination_address']=='테스트 도로 10')
 call(a,'DELETE',f"/corporate/vehicle-reservations/{extra['id']}")
 assert call(a,'PUT',path,dict(booking,destination_address='   '))['destination_address'] is None
 assert call(a,'PUT',path,dict(booking,destination_address='시험 주소'))['destination_address']=='시험 주소'
 check('explicit null clears the address',call(a,'PUT',path,dict(booking,destination_address=None))['destination_address'] is None)
 check('general vehicle audit excludes the address field',not sql("SELECT EXISTS(SELECT 1 FROM fleet_vehicle_audit WHERE owner_id=%s AND action IN ('reservation','reservation_cancel') AND (before_value ? 'destination_address' OR after_value ? 'destination_address'))",(a,)))
 call(a,'DELETE',f"/corporate/reservations/{r['id']}",expected=404);check('legacy API cannot delete asset booking')
 call(b,'PUT',f"/corporate/vehicle-reservations/{r['id']}",booking,404)
 call(a,'DELETE',f"/corporate/vehicle-reservations/{r['id']}");check('cancellation retained',sql('SELECT status FROM vehicle_reservations WHERE id=%s',(r['id'],))=='cancelled')
 # Seed deterministic historical assignments, leaving all production rows untouched.
 sql('DELETE FROM fleet_vehicle_bindings WHERE owner_id=%s',(a,))
 for v,start,end in [(va,'2026-10-01','2026-10-08T02:05:00Z'),(vb,'2026-10-08T02:05:00Z',None)]:
  sql("INSERT INTO fleet_vehicle_bindings(vehicle_id,owner_id,device_id,terminal_name,is_primary,started_at,ended_at) VALUES(%s,%s,%s,'SIM fixture',true,%s,%s)",(v['id'],a,d1,start,end))
 for hour in (1,2,3):
  start=datetime.datetime(2026,10,8,hour,tzinfo=datetime.timezone.utc);end=start+datetime.timedelta(minutes=10)
  for kind,at in [('wake',start),('sleep_enter',end)]:sql('INSERT INTO events(device_id,user_id,kind,occurred_at) VALUES(%s,%s,%s,%s)',(d1,a,kind,at))
  for step in range(3):sql("INSERT INTO location_records(device_id,user_id,source,fix,lat,lng,recorded_at) VALUES(%s,%s,'l80',true,%s,127,%s)",(d1,a,35+step*.001,start+datetime.timedelta(minutes=step*5)))
 suffix='/trips?from=2026-10-08&to=2026-10-08'
 atrips=call(a,'GET',f"/corporate/vehicles/{va['id']}"+suffix);btrips=call(a,'GET',f"/corporate/vehicles/{vb['id']}"+suffix)
 check('old/new vehicles own their historical periods',len(atrips)==2 and len(btrips)==2)
 check('cross-boundary trip excluded from both sums',atrips[-1]['allocation_status']==btrips[0]['allocation_status']=='boundary_review' and atrips[-1]['distance_m'] is None and btrips[0]['distance_m'] is None)
 check('whole trips remain measurable',atrips[0]['distance_m']>0 and btrips[-1]['distance_m']>0)
 # Half-open boundary: a trip ending exactly at handover belongs only to the old car.
 sql("UPDATE fleet_vehicle_bindings SET started_at='2026-10-08T02:10:00Z' WHERE vehicle_id=%s",(vb['id'],))
 sql("UPDATE fleet_vehicle_bindings SET ended_at='2026-10-08T02:10:00Z' WHERE vehicle_id=%s",(va['id'],))
 exact_a=call(a,'GET',f"/corporate/vehicles/{va['id']}"+suffix);exact_b=call(a,'GET',f"/corporate/vehicles/{vb['id']}"+suffix)
 check('exact handover endpoint counted once',len(exact_a)==2 and len(exact_b)==1 and all(t['allocation_status']=='assigned' for t in exact_a+exact_b))
 sql("UPDATE fleet_vehicle_bindings SET ended_at='2026-10-08T02:05:00Z' WHERE vehicle_id=%s",(va['id'],))
 sql("UPDATE fleet_vehicle_bindings SET started_at='2026-10-08T02:05:00Z' WHERE vehicle_id=%s",(vb['id'],))
 image=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1cAAAAASUVORK5CYII=')
 photo=upload(a,f"/corporate/vehicles/{va['id']}/photo",{},image,'image/png')
 doc=upload(a,f"/corporate/vehicles/{va['id']}/documents",{'kind':'registration'},image,'image/png')
 check('private vehicle photo readable',call(a,'GET',f"/corporate/vehicles/{va['id']}/photo",binary=True)==image)
 call(b,'GET',f"/corporate/vehicles/{va['id']}/photo",expected=404)
 call(b,'GET',f"/documents/{doc['id']}/download",expected=404);check('photo and document isolated from another account')
 original_count=sql('SELECT count(*) FROM location_records WHERE device_id=%s AND user_id=%s',(d1,a))
 # Owner release automatically closes bindings, not the asset or history.
 sql('UPDATE devices SET owner_id=%s WHERE id=%s',(b,d1))
 check('owner change ends active connections',not vehicle(a,vb['id'])['bindings'])
 check('vehicle documents retained after SIM transfer',call(a,'GET',f"/documents/{doc['id']}/download",binary=True)==image)
 call(a,'DELETE',f"/documents/{doc['id']}")
 check('old account history retained',call(a,'GET',f"/corporate/vehicles/{va['id']}"+suffix)==atrips)
 call(b,'GET',f"/corporate/vehicles/{va['id']}"+suffix,expected=404)
 check('telemetry identity and samples unchanged',sql('SELECT count(*) FROM location_records WHERE device_id=%s AND user_id=%s',(d1,a))==original_count)
 # Historical annotations stay editable by the old vehicle owner after SIM release.
 trip=atrips[0]
 trip_path=f"/corporate/vehicles/{va['id']}/trips/annotation"
 annotation=dict(binding_id=trip['binding_id'],source_device_id=d1,trip_started_at=trip['source_started_at'],purpose='business',note='역사 보존')
 catalog='/corporate/trip-purposes'
 category=call(a,'POST',catalog,dict(name='운행 점검',active=True))
 other_category=call(b,'GET',catalog)[0]
 call(a,'PATCH',trip_path,dict(annotation,company_purpose_id=other_category['id']),400)
 call(a,'PATCH',trip_path,dict(annotation,company_purpose_id=category['id']))
 actual=call(a,'GET',f"/corporate/vehicles/{va['id']}"+suffix)[0]['annotation']
 check('historic trip reads selected local purpose and original statutory usage',actual['company_purpose_name']=='운행 점검' and actual['purpose']=='business')
 archived=call(a,'DELETE',f"{catalog}/{category['id']}?"+urllib.parse.urlencode({'updated_at':category['updated_at']}))
 call(a,'PATCH',trip_path,annotation)
 check('trip reference survives deactivation and legacy annotation edit',archived['archived'] and call(a,'GET',catalog)[0]['trip_count']==1)
 call(a,'PATCH',trip_path,dict(annotation,company_purpose_id=None))
 call(a,'PATCH',trip_path,dict(annotation,company_purpose_id=category['id']),400)
 check('clearing disabled trip classification retains original statute',call(a,'GET',f"/corporate/vehicles/{va['id']}"+suffix)[0]['annotation']['company_purpose_id'] is None)
 check('historical annotation survives SIM ownership change',sql('SELECT purpose FROM trip_annotations WHERE device_id=%s AND user_id=%s',(d1,a))=='business')
 # Reusing the SIM for the other account cannot expose the old account's events.
 foreign=connect(b,foreign,[d1],d1)
 check('new owner cannot inherit old telemetry',not call(b,'GET',f"/corporate/vehicles/{foreign['id']}"+suffix))
 # The trips/report above use an explicit historical range. The stats endpoint
 # has no range parameter and always reads the database's current Korean month.
 # Give the second SIM its own full-day binding so this also works on the 1st.
 stats_day=sql("SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Seoul')::date")
 day_start=datetime.datetime.combine(stats_day,datetime.time(),datetime.timezone(datetime.timedelta(hours=9)))
 day_end=day_start+datetime.timedelta(days=1)
 sql("""INSERT INTO fleet_vehicle_bindings(vehicle_id,owner_id,device_id,terminal_name,is_primary,started_at,ended_at)
        VALUES(%s,%s,%s,'Monthly stats fixture',true,%s,%s)""",(va['id'],a,d2,day_start,day_end))
 sql("UPDATE devices SET owner_id=%s WHERE id=%s",(b,d2))
 sql("INSERT INTO daily_stats(device_id,user_id,date,fix_count,distance_m,last_fix_at) VALUES(%s,%s,%s,3,600,%s)",(d2,a,stats_day,day_start))
 stat=call(a,'GET','/corporate/vehicle-stats')['per_device']
 check('statistics key is vehicle id',set(x['vehicle_id'] for x in stat)=={va['id'],vb['id']})
 check('historical full-day distance belongs only to old vehicle',next(x['total_distance_m'] for x in stat if x['vehicle_id']==va['id'])==600 and next(x['total_distance_m'] for x in stat if x['vehicle_id']==vb['id'])==0)
 sql("INSERT INTO subscriptions(user_id,kind,expires_at) VALUES(%s,'corporate_report',now()+interval '1 day')",(a,))
 blob=call(a,'GET',f"/corporate/report.xlsx?scope=vehicles&type=nts&month=2026-10&vehicle_ids={va['id']}",binary=True)
 with zipfile.ZipFile(io.BytesIO(blob)) as z:
  strings=z.read('xl/sharedStrings.xml').decode();names=z.read('xl/workbook.xml').decode();check('vehicle XLSX includes boundary review and asset',('합계 제외' in strings and '독립 차량 A' in names))
 # Long notes from two vehicles must lead to the right appendix and printed footer.
 for hour,tag in [(1,'NOTE-FIRST'),(3,'NOTE-SECOND')]:
  start=datetime.datetime(2026,10,8,hour,tzinfo=datetime.timezone.utc)
  sql('INSERT INTO trip_annotations(user_id,device_id,trip_started_at,note) VALUES(%s,%s,%s,%s) ON CONFLICT (device_id,user_id,trip_started_at) DO UPDATE SET note=EXCLUDED.note',(a,d1,start,(tag+'\n')*35))
 blob=call(a,'GET',f"/corporate/report.xlsx?scope=vehicles&type=nts&month=2026-10&vehicle_ids={va['id']},{vb['id']}",binary=True)
 with zipfile.ZipFile(io.BytesIO(blob)) as z:
  ns={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
  names=[e.attrib['name'] for e in ET.fromstring(z.read('xl/workbook.xml')).findall('s:sheets/s:sheet',ns)]
  strings=[''.join(e.itertext()) for e in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('s:si',ns)]
  check('one appendix per vehicle with long notes',names[2:]==['비고 부록 1','비고 부록 2'])
  def sheet_parts(index):
   sheet=ET.fromstring(z.read(f'xl/worksheets/sheet{index}.xml'))
   text=' '.join(strings[int(cell.findtext('s:v',namespaces=ns))] for cell in sheet.findall('.//s:c[@t="s"]',ns))
   return text,sheet.findtext('s:headerFooter/s:oddFooter',namespaces=ns)
  for i,name in enumerate(names[:2],1):
   body,footer=sheet_parts(i)
   notes,note_footer=sheet_parts(i+2)
   own,other=('NOTE-FIRST','NOTE-SECOND') if '독립 차량 A' in name else ('NOTE-SECOND','NOTE-FIRST')
   check(f'vehicle {i} appendix matches row reference, note contents and footer',names[i+1] in body and own in notes and other not in notes and footer and note_footer==footer)
 check('audit exists',len(call(a,'GET',f"/corporate/vehicles/{va['id']}/audit"))>=3)
 print(json.dumps({'passed':len(checks),'checks':checks},ensure_ascii=False))
finally:
 if users:
  cur.execute("SELECT profile->>'car_image_url' FROM fleet_vehicles WHERE owner_id=ANY(%s)",(users,))
  for (url,) in cur.fetchall():
   if url:
    f=(pathlib.Path(__file__).resolve().parent/'private/car-images')/pathlib.Path(url).name
    if f.name.startswith('fleet_'):f.unlink(missing_ok=True)
  cur.execute('DELETE FROM vehicle_reservations WHERE user_id=ANY(%s)',(users,))
  cur.execute('DELETE FROM fleet_vehicles WHERE owner_id=ANY(%s)',(users,))
  cur.execute('DELETE FROM devices WHERE id=ANY(%s)',(devices,))
  cur.execute('DELETE FROM privacy_account_controls WHERE user_id=ANY(%s)',(users,))
  cur.execute('DELETE FROM privacy_company_link_history WHERE company_owner_id=ANY(%s) AND subject_id=ANY(%s)',(users,users))
  cur.execute('DELETE FROM users WHERE id=ANY(%s)',(users,))
 db.close()
