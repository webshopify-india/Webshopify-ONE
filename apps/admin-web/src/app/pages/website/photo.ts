/** Longer than the longest side a page needs; a phone's photo is three times that. */
const LONGEST = 1600;

/**
 * A photo made smaller before it is sent: a shop's line is slow, and where the photo was taken, which the file may say,
 * never leaves the phone. Null: the browser cannot read it.
 */
export async function smaller(file: Blob): Promise<Blob | null> {
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(file);
  } catch {
    return null;
  }
  const by = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * by));
  canvas.height = Math.max(1, Math.round(picture.height * by));
  const on = canvas.getContext('2d');
  if (!on) return null;
  // JPEG knows no see-through.
  on.fillStyle = '#fff';
  on.fillRect(0, 0, canvas.width, canvas.height);
  on.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.88));
}
