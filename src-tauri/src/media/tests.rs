// SPDX-License-Identifier: 0BSD
use super::*;

#[test]
fn the_demo_contains_playable_linked_embedded_and_animated_media() {
    let source = include_bytes!("../../../demo/demo.pdf");
    let clip = include_bytes!("../../../demo/demo.mp4");
    let catalog = Catalog::load(source, None).unwrap();
    // In the bundle the linked video comes from the embedded demo assets.
    // The movie on page 4 must be read from its PDF EmbeddedFile stream.
    assert!(matches!(
        catalog.pages[&3][0].asset,
        Asset::Video {
            source: video::Video::Linked(_),
            ..
        }
    ));
    assert!(matches!(
        catalog.pages[&4][0].asset,
        Asset::Video {
            source: video::Video::Embedded(_),
            ..
        }
    ));
    assert_eq!(catalog.bytes(3, 0, None).unwrap(), clip);
    assert_eq!(catalog.bytes(4, 0, None).unwrap(), clip);
    let mixed = &catalog.pages[&5];
    assert_eq!(mixed.len(), 3);
    assert_ne!(mixed[0].rect, mixed[1].rect);
    assert_eq!(catalog.bytes(5, 0, None).unwrap(), clip);
    assert_eq!(catalog.bytes(5, 1, None).unwrap(), clip);
    let info = mixed[2].info(2);
    assert_eq!(
        (info.frame_count, info.fps, info.autoplay, info.looping),
        (12, 6., true, true)
    );
    let bytes = catalog.bytes(5, 2, None).unwrap();
    let pdf = Pdf::load_mem(&bytes).unwrap();
    assert_eq!(pdf.get_pages().len(), 12);
    assert!(pdf.catalog().unwrap().get(b"AcroForm").is_err());
    assert!(pdf.catalog().unwrap().get(b"OpenAction").is_err());
    let pages = pdf.get_pages();
    let forms: Vec<_> = pages
        .values()
        .map(|&id| {
            let page = pdf.get_dictionary(id).unwrap();
            pdf::field(&pdf, page, &[b"Resources", b"XObject", b"Frame"])
                .unwrap()
                .as_reference()
                .unwrap()
        })
        .collect();
    assert_ne!(forms[0], forms[1]);
}

#[test]
fn linked_files_require_an_actual_clip_in_the_deck_folder() {
    let folder = tempfile::tempdir().unwrap();
    let root = folder.path().join("slides");
    fs::create_dir(&root).unwrap();
    let path = root.join("talk.pdf");
    let pdf = Pdf::new();
    let media = video::Video::Linked("demo.mp4".into());
    let clip = b"\0\0\0\x18ftypisom";
    fs::write(root.join("demo.mp4"), clip).unwrap();
    assert_eq!(
        video::read(&media, &pdf, Some(&path), "video/mp4").unwrap(),
        clip
    );
    fs::write(root.join("demo.mp4"), "Not a video").unwrap();
    assert!(video::read(&media, &pdf, Some(&path), "video/mp4").is_err());
    #[cfg(unix)]
    {
        let outside = folder.path().join("other.mp4");
        fs::write(&outside, clip).unwrap();
        std::os::unix::fs::symlink(&outside, root.join("escape.mp4")).unwrap();
        assert!(video::read(
            &video::Video::Linked("escape.mp4".into()),
            &pdf,
            Some(&path),
            "video/mp4"
        )
        .is_err());
    }
}

#[test]
fn sidecar_regions_keep_their_legacy_top_left_coordinate_system() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("talk.pdf");
    fs::write(
        path.with_extension("beamertrack.json"),
        r#"{"slides":[{"page":1,"videos":[{"file":"sample.mp4","rect":[4,8,64,28]}]}]}"#,
    )
    .unwrap();
    let catalog = Catalog::load(include_bytes!("../../../demo/demo.pdf"), Some(&path)).unwrap();
    let asset = &catalog.pages[&1][0];
    assert!(matches!(asset.asset, Asset::Video { .. }));
    let [l, t, r, b] = asset.rect;
    assert!((r / l - 16.).abs() < 1e-5 && (b / t - 3.5).abs() < 1e-5);
}
