import { useEffect, useState } from 'react';
import { api } from '../api';
import { carPhotoUrl } from '../lib/carPhoto';
import Icon from './Icon';

export default function CarImage({ deviceId, vehicleId, version, model, unassigned = false, compact = false, alt = '', fallback = null }) {
  const [source, setSource] = useState(null);
  useEffect(() => {
    setSource(null);
    if (!version) return;
    const controller = new AbortController();
    let url;
    (vehicleId ? api.getFleetPhoto(vehicleId,{signal:controller.signal}) : api.getCarImage(deviceId, { signal: controller.signal })).then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob); setSource(url);
    }).catch(() => {});
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [deviceId, vehicleId, version]);
  // Uploaded photo first; otherwise the stock photo for this model; otherwise a placeholder that says what is missing.
  const stock = !source && model && !unassigned ? carPhotoUrl(model) : null;
  if (source || stock) return <img src={source || stock} alt={alt || model || ''} />;
  if (fallback) return fallback;
  const label = unassigned ? '차량 미배정' : '이미지 준비 중';
  return <span role="img" aria-label={label} className="car-image-placeholder" style={{display:'inline-flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:2,fontSize:10,whiteSpace:'nowrap',color:'var(--text-3)',lineHeight:1.2,textAlign:'center'}}><Icon name="car" size={18}/>{compact ? (unassigned ? '미배정' : '준비 중') : label}</span>;
}
