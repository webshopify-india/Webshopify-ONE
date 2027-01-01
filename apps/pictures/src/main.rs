//! `pictures 96x96 320 960 < photo > sizes`
//!
//! Reads a JPEG, PNG or WebP picture and writes it smaller, as WebP, once for each size named: `320` is the longer side,
//! `96x96` is cut to that shape from the middle. Nothing of the file but its pixels comes through: no place, no camera, no
//! name. A picture is never made larger.
//!
//! What it writes, for each size: width, height and length as 32-bit numbers, lowest byte first, then the file.
//! Ends with 0; 2: not a picture it knows; 3: too large; 1: anything else.

use fast_image_resize::{ResizeOptions, Resizer, images::Image, PixelType};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits, metadata::Orientation};
use std::io::{Cursor, Read, Write, stdin, stdout};
use std::process::ExitCode;

const FILE_MOST: u64 = 12 * 1024 * 1024;
const SIDE_MOST: u32 = 12_000;
const PIXELS_MOST: u64 = 50_000_000;
const QUALITY: f32 = 76.0;

#[derive(Debug, PartialEq)]
enum Refusal {
    NotAPicture,
    TooLarge,
    Failed(String),
}

#[derive(Debug, PartialEq, Clone, Copy)]
enum Size {
    Longest(u32),
    Cut(u32, u32),
}

struct Made {
    width: u32,
    height: u32,
    file: Vec<u8>,
}

fn size(text: &str) -> Option<Size> {
    let side = |t: &str| t.parse::<u32>().ok().filter(|n| (16..=2_000).contains(n));
    match text.split_once('x') {
        Some((w, h)) => Some(Size::Cut(side(w)?, side(h)?)),
        None => Some(Size::Longest(side(text)?)),
    }
}

fn read(file: &[u8]) -> Result<DynamicImage, Refusal> {
    let mut reader = ImageReader::new(Cursor::new(file)).with_guessed_format().map_err(|_| Refusal::NotAPicture)?;
    if !matches!(reader.format(), Some(ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::WebP)) {
        return Err(Refusal::NotAPicture);
    }
    // Looked at before a pixel is unpacked: a small file can claim to be an enormous picture.
    let mut limits = Limits::default();
    limits.max_image_width = Some(SIDE_MOST);
    limits.max_image_height = Some(SIDE_MOST);
    limits.max_alloc = Some(PIXELS_MOST * 8);
    reader.limits(limits);
    let refused = |e: image::ImageError| match e {
        image::ImageError::Limits(_) => Refusal::TooLarge,
        _ => Refusal::NotAPicture,
    };
    let mut decoder = reader.into_decoder().map_err(refused)?;
    let (w, h) = decoder.dimensions();
    if w == 0 || h == 0 {
        return Err(Refusal::NotAPicture);
    }
    if u64::from(w) * u64::from(h) > PIXELS_MOST {
        return Err(Refusal::TooLarge);
    }
    // A phone writes down how it was held instead of turning the picture.
    let turned = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut picture = DynamicImage::from_decoder(decoder).map_err(refused)?;
    picture.apply_orientation(turned);
    Ok(picture)
}

/// On white: a cut-out of a product has no colour behind it, and would be black on some pages.
fn on_white(picture: DynamicImage) -> (u32, u32, Vec<u8>) {
    let (w, h) = (picture.width(), picture.height());
    if !picture.color().has_alpha() {
        return (w, h, picture.into_rgb8().into_raw());
    }
    let rgb = picture
        .into_rgba8()
        .pixels()
        .flat_map(|p| {
            let a = u32::from(p[3]);
            [0, 1, 2].map(|i| ((u32::from(p[i]) * a + 255 * (255 - a) + 127) / 255) as u8)
        })
        .collect();
    (w, h, rgb)
}

fn make(file: &[u8], sizes: &[Size]) -> Result<Vec<Made>, Refusal> {
    let failed = |e: String| Refusal::Failed(e);
    let (w, h, rgb) = on_white(read(file)?);
    let whole = Image::from_vec_u8(w, h, rgb, PixelType::U8x3).map_err(|e| failed(e.to_string()))?;
    let mut resizer = Resizer::new();
    sizes
        .iter()
        .map(|&size| {
            let (to_w, to_h) = match size {
                Size::Cut(a, b) => {
                    // The shape stays also when the picture is smaller than asked for.
                    let by = f64::min(1.0, f64::min(f64::from(w) / f64::from(a), f64::from(h) / f64::from(b)));
                    (((f64::from(a) * by).round() as u32).max(1), ((f64::from(b) * by).round() as u32).max(1))
                }
                Size::Longest(most) => {
                    let by = f64::min(1.0, f64::from(most) / f64::from(w.max(h)));
                    (((f64::from(w) * by).round() as u32).max(1), ((f64::from(h) * by).round() as u32).max(1))
                }
            };
            let mut small = Image::new(to_w, to_h, PixelType::U8x3);
            let options = ResizeOptions::new();
            let options = if matches!(size, Size::Cut(..)) { options.fit_into_destination(Some((0.5, 0.5))) } else { options };
            resizer.resize(&whole, &mut small, &options).map_err(|e| failed(e.to_string()))?;
            let file = webp::Encoder::from_rgb(small.buffer(), to_w, to_h).encode_simple(false, QUALITY).map_err(|e| failed(format!("{e:?}")))?;
            Ok(Made { width: to_w, height: to_h, file: file.to_vec() })
        })
        .collect()
}

fn run() -> Result<(), Refusal> {
    let sizes: Option<Vec<Size>> = std::env::args().skip(1).map(|a| size(&a)).collect();
    let sizes = sizes.filter(|s| (1..=6).contains(&s.len())).ok_or_else(|| Refusal::Failed("usage: pictures 96x96 320 960 < photo > sizes".into()))?;
    let io = |e: std::io::Error| Refusal::Failed(e.to_string());
    let mut file = Vec::new();
    stdin().take(FILE_MOST + 1).read_to_end(&mut file).map_err(io)?;
    if file.len() as u64 > FILE_MOST {
        return Err(Refusal::TooLarge);
    }
    let made = make(&file, &sizes)?;
    // Written only when all of them are there.
    let mut out = stdout().lock();
    for m in made {
        for n in [m.width, m.height, m.file.len() as u32] {
            out.write_all(&n.to_le_bytes()).map_err(io)?;
        }
        out.write_all(&m.file).map_err(io)?;
    }
    out.flush().map_err(io)
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(Refusal::NotAPicture) => ExitCode::from(2),
        Err(Refusal::TooLarge) => ExitCode::from(3),
        Err(Refusal::Failed(why)) => {
            eprintln!("{why}");
            ExitCode::from(1)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage, Rgba, RgbaImage};

    fn written(picture: &DynamicImage, as_: ImageFormat) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        picture.write_to(&mut out, as_).unwrap();
        out.into_inner()
    }
    /// Red on the left, blue on the right.
    fn halves(w: u32, h: u32) -> DynamicImage {
        RgbImage::from_fn(w, h, |x, _| if x < w / 2 { Rgb([220, 20, 20]) } else { Rgb([20, 20, 220]) }).into()
    }
    fn seen(m: &Made) -> RgbImage {
        let p = image::load_from_memory_with_format(&m.file, ImageFormat::WebP).unwrap().into_rgb8();
        assert_eq!((p.width(), p.height()), (m.width, m.height));
        p
    }
    fn shapes(file: &[u8], sizes: &[Size]) -> Vec<(u32, u32)> {
        make(file, sizes).unwrap().iter().map(|m| (m.width, m.height)).collect()
    }
    /// The smallest note a camera leaves: how it was held.
    fn held(mut jpeg: Vec<u8>, how: u8) -> Vec<u8> {
        let mut note = b"\xff\xe1\x00\x22Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0".to_vec();
        note.extend([how, 0, 0, 0, 0, 0, 0, 0]);
        jpeg.splice(2..2, note);
        jpeg
    }

    #[test]
    fn keeps_the_shape_and_never_grows() {
        let file = written(&halves(1000, 500), ImageFormat::Jpeg);
        assert_eq!(shapes(&file, &[Size::Longest(320), Size::Longest(2000), Size::Cut(96, 96)]), [(320, 160), (1000, 500), (96, 96)]);
        assert_eq!(shapes(&written(&halves(40, 20), ImageFormat::Png), &[Size::Cut(96, 96), Size::Longest(320)]), [(20, 20), (40, 20)]);
        assert_eq!(shapes(&written(&halves(2000, 2), ImageFormat::Png), &[Size::Longest(100)]), [(100, 1)]);
    }

    #[test]
    fn cuts_from_the_middle() {
        let p = seen(&make(&written(&halves(900, 300), ImageFormat::Png), &[Size::Cut(90, 90)]).unwrap()[0]);
        assert!(p.get_pixel(20, 45)[0] > 150 && p.get_pixel(70, 45)[2] > 150);
    }

    #[test]
    fn turns_a_photo_the_way_the_phone_was_held() {
        let file = held(written(&halves(400, 200), ImageFormat::Jpeg), 6);
        let made = make(&file, &[Size::Longest(200)]).unwrap();
        assert_eq!((made[0].width, made[0].height), (100, 200));
        let p = seen(&made[0]);
        assert!(p.get_pixel(50, 20)[0] > 150 && p.get_pixel(50, 180)[2] > 150);
        // And says nothing of it any more.
        assert!(!made[0].file.windows(4).any(|w| w == b"Exif" || w == b"EXIF"));
    }

    #[test]
    fn puts_what_has_no_background_on_white() {
        let clear: DynamicImage = RgbaImage::from_pixel(50, 50, Rgba([0, 0, 0, 0])).into();
        let p = seen(&make(&written(&clear, ImageFormat::Png), &[Size::Longest(50)]).unwrap()[0]);
        assert!(p.pixels().all(|x| x.0.iter().all(|c| *c > 250)));
    }

    #[test]
    fn refuses_what_is_no_picture_or_too_large() {
        let none = |f: &[u8]| make(f, &[Size::Longest(100)]).err();
        assert_eq!(none(b""), Some(Refusal::NotAPicture));
        assert_eq!(none(b"<svg onload=alert(1)>"), Some(Refusal::NotAPicture));
        assert_eq!(none(b"GIF89a\x01\0\x01\0\0\0\0;"), Some(Refusal::NotAPicture));
        let whole = written(&halves(300, 300), ImageFormat::Png);
        assert_eq!(none(&whole[..whole.len() / 2]), Some(Refusal::NotAPicture));
        // A few bytes that claim 60,000 by 60,000, with the sum of the header made right.
        let mut claims = whole.clone();
        claims[16..24].copy_from_slice(&[0, 0, 0xea, 0x60, 0, 0, 0xea, 0x60]);
        let sum = claims[12..29].iter().fold(!0u32, |c, b| (0..8).fold(c ^ u32::from(*b), |c, _| if c & 1 == 1 { (c >> 1) ^ 0xedb8_8320 } else { c >> 1 }));
        claims[29..33].copy_from_slice(&(!sum).to_be_bytes());
        assert_eq!(none(&claims), Some(Refusal::TooLarge));
    }

    #[test]
    fn survives_files_with_bytes_changed() {
        for as_ in [ImageFormat::Jpeg, ImageFormat::Png, ImageFormat::WebP] {
            let good = written(&halves(64, 48), as_);
            let mut n = 1u32;
            for _ in 0..400 {
                let mut bad = good.clone();
                for _ in 0..3 {
                    n = n.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    let at = n as usize % bad.len();
                    bad[at] = (n >> 16) as u8;
                }
                // Any answer will do; breaking off will not.
                let _ = make(&bad, &[Size::Longest(32)]);
            }
        }
    }

    #[test]
    fn reads_sizes() {
        assert_eq!(size("320"), Some(Size::Longest(320)));
        assert_eq!(size("96x64"), Some(Size::Cut(96, 64)));
        for bad in ["", "0", "9999", "x", "96x", "-5", "1e3"] {
            assert_eq!(size(bad), None, "{bad}");
        }
    }
}
