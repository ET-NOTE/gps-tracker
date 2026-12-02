import { useEffect, useState } from 'react';
import { api } from '../api';
import { carImageDirectory, stockPhotoId } from '../lib/carPhoto';
import Icon from './Icon';
import CarPhotoCredits from './CarPhotoCredits';
import './CarImage.css';

function StockPhoto({ id, model, fallback, showCredit }) {
  const [failed, setFailed] = useState(false);
  if (!id || failed) return fallback;
  return <>
    <img src={carImageDirectory + id + '.jpg'} alt={model + ' 차종 기본 사진'}
      title={model + ' 차종 기본 사진'} onError={() => setFailed(true)}/>
    {showCredit && <CarPhotoCredits photoId={id}/>}
  </>;
}

function PrivatePhoto({ vehicleId, deviceId, alt, children }) {
  const [source, setSource] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let url;
    const request = vehicleId ? api.getFleetPhoto(vehicleId, options) : api.getCarImage(deviceId, options);
    request.then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setSource(url);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [vehicleId, deviceId]);
  if (failed) return children;
  return source ? <img src={source} alt={alt} onError={() => setFailed(true)}/> : null;
}

export default function CarImage({ deviceId, vehicleId, version, model, alt = '', compact = false, showCredit = false, fallback }) {
  const id = stockPhotoId(model);
  const empty = fallback ?? <span className="car-photo-placeholder" role="img" aria-label="차량 사진 없음">
    <Icon name="car" size={compact ? 20 : 24}/>{!compact && '등록된 사진 없음'}
  </span>;
  const stock = <StockPhoto key={id || ''} id={id} model={model} fallback={empty} showCredit={showCredit}/>;
  if (!version || !(vehicleId || deviceId)) return stock;
  // Changing identity or revision unmounts the old blob before the next paint.
  return <PrivatePhoto key={JSON.stringify([vehicleId, deviceId, version])} vehicleId={vehicleId}
    deviceId={deviceId} alt={alt}>{stock}</PrivatePhoto>;
}
