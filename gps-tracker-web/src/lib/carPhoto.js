// Models with a stock photo (Wikimedia Commons, CC BY-SA 4.0 — see public/car-images/CREDITS.txt).
// Anything else returns null so the caller shows the placeholder, never another car's photo.
const photos = [
  [/그랜저|grandeur/i, 'grandeur'], [/\bK5\b/i, 'k5'], [/쏘나타|sonata/i, 'sonata'], [/G80/i, 'g80'],
  [/투싼|tucson/i, 'tucson'], [/아이오닉\s*5|ioniq\s*5/i, 'ioniq5'], [/\bK8\b/i, 'k8'],
  [/아반떼|avante|elantra/i, 'avante_cn7'], [/쏘렌토|sorento/i, 'sorento'], [/포터|porter/i, 'porter2'],
  [/마이티|mighty/i, 'mighty'], [/봉고|bongo/i, 'bongo3'],
];
export function carPhotoUrl(model) {
  const hit = photos.find(([re]) => re.test(String(model || '')));
  return hit ? `${import.meta.env.BASE_URL}car-images/${hit[1]}.jpg` : null;
}
