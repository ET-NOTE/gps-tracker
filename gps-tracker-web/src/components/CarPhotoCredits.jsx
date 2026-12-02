import { carImageDirectory, stockPhotoId } from '../lib/carPhoto';

export default function CarPhotoCredits({ photoId, models }) {
  if (models && !models.some(stockPhotoId)) return null;
  const anchor = photoId ? '#' + photoId : '';
  return <a className="car-photo-credit" href={carImageDirectory + 'credits.html' + anchor}
    target="_blank" rel="noopener noreferrer">기본 사진 출처</a>;
}
