export function fleetAssetLabel(vehicle) {
  const name = vehicle.name?.trim(), plate = vehicle.license_plate?.trim();
  if (plate) return [...new Set([name, plate].filter(Boolean))].join(' · ');
  const terminal = vehicle.bindings?.find(b => b.is_primary)?.terminal_name;
  return `${name || '차량 정보 미등록'} · ${terminal ? `단말: ${terminal}` : `차량 ${vehicle.id}`}`;
}

export function projectFleetAssets(assets=[],devices=[]) {
  return assets.map(asset=>{
    const primary = asset.bindings.find(b => b.is_primary && b.device_id != null && !b.ended_at);
    const sim = primary && devices.find(d => d.id === primary.device_id);
    const terminalLabel = primary
      ? sim?.display_name || sim?.device_uid || primary.terminal_name || '연결된 단말기'
      : '단말기 미연결';
    const telemetry={...sim};
    if(primary && !(Date.parse(sim?.last_fix_at)>=Date.parse(primary.started_at))) {
      for(const key of ['last_lat','last_lng','last_fix_at'])telemetry[key]=null;
    }
    return {...telemetry,...asset.profile,id:asset.id,fleet_vehicle_id:asset.id,source_device_id:sim?.id,
      car_image_url:asset.profile?.car_image_url ?? null,
      has_primary_terminal:Boolean(primary),
      terminal_status_label:sim ? null : primary ? '연결됨 · 통신 정보 확인 불가' : '미연결',
      vehicle_name:asset.name,car_model:asset.car_model,car_plate:asset.license_plate,license_plate:asset.license_plate,
      display_name:terminalLabel,device_uid:sim?.device_uid||'',
      department:asset.department,enabled:asset.enabled,created_at:asset.created_at,asset};
  });
}
