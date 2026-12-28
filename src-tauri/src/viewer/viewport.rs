use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub density: f64,
    pub window_width: f64,
    pub window_height: f64,
    pub light: bool,
}

impl Area {
    pub fn valid(self) -> bool {
        (0.25..=8.).contains(&self.density)
            && [
                self.width,
                self.height,
                self.window_width,
                self.window_height,
            ]
            .iter()
            .all(|v| (1.0..=65536.).contains(v))
            && self.x.is_finite()
            && self.y.is_finite()
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct Frame {
    pub left: f64,
    pub top: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Input {
    Resize { area: Area },
    Fit,
    Actual { point: Option<Point> },
    Peek { on: bool, point: Option<Point> },
    Scale { factor: f64, point: Option<Point> },
    Pan { x: f64, y: f64 },
}

#[derive(Clone, Copy)]
struct View {
    // None means one image pixel per device pixel, including after a DPI change.
    zoom: Option<f64>,
    offset: Point,
}

impl Default for View {
    fn default() -> Self {
        Self {
            zoom: Some(1.),
            offset: Point::default(),
        }
    }
}

pub struct Viewport {
    pub area: Area,
    pixels: [u32; 2],
    known: bool,
    view: View,
    pending: Option<Option<Point>>,
    peek: Option<Option<Point>>,
}

fn bounded(offset: f64, overflow: f64) -> f64 {
    let edge = overflow.max(0.) * 0.5;
    offset.clamp(-edge, edge)
}

impl Viewport {
    pub fn new(area: Area, pixels: [u32; 2]) -> Self {
        Self {
            area,
            pixels,
            known: false,
            view: View::default(),
            pending: None,
            peek: None,
        }
    }

    pub fn dimensions(&mut self, pixels: [u32; 2]) {
        self.known = true;
        self.pixels = pixels;
        if let Some(point) = self.pending.take() {
            self.view = self.zoom_at(None, point);
        }
    }

    pub fn cancel_detail(&mut self) {
        self.peek = None;
        self.pending = None;
        if self.view.zoom.is_none() {
            self.view = View::default()
        }
    }

    pub fn dimensions_if_known(&self) -> Option<[u32; 2]> {
        self.known.then_some(self.pixels)
    }

    pub fn fitted(&self) -> bool {
        self.pending.is_none() && self.view.zoom == Some(1.)
    }
    pub fn actual(&self) -> bool {
        self.view.zoom.is_none() || self.pending.is_some() || self.peek.is_some()
    }
    pub fn wants_detail(&self) -> bool {
        !self.fitted() || self.peek.is_some() || self.pending.is_some()
    }
    pub fn zoom(&self) -> f64 {
        self.view
            .zoom
            .unwrap_or_else(|| 1. / (self.fit_scale() * self.area.density))
    }

    fn fit_scale(&self) -> f64 {
        (self.area.width / self.pixels[0] as f64).min(self.area.height / self.pixels[1] as f64)
    }

    fn bounds(&self, view: View) -> Frame {
        let a = self.area;
        let scale = view.zoom.map_or(1. / a.density, |z| self.fit_scale() * z);
        let width = self.pixels[0] as f64 * scale;
        let height = self.pixels[1] as f64 * scale;
        let origin = |d, offset, start: f64| {
            let pos = bounded(offset, d) - d * 0.5;
            if view.zoom.is_none() {
                ((pos + start) * a.density).round() / a.density - start
            } else {
                pos
            }
        };
        Frame {
            left: origin(width - a.width, view.offset.x, a.x),
            top: origin(height - a.height, view.offset.y, a.y),
            width,
            height,
        }
    }

    fn zoom_at(&self, zoom: Option<f64>, point: Option<Point>) -> View {
        if zoom == Some(1.) {
            return View::default();
        }
        let a = self.area;
        let before = self.bounds(self.view);
        let after = self.bounds(View {
            zoom,
            ..View::default()
        });
        let ratio = after.width / before.width;
        let anchor = point.unwrap_or(Point {
            x: a.width * 0.5,
            y: a.height * 0.5,
        });
        let shift = |p, start, d| bounded(p - (p - start) * ratio + d * 0.5, d);
        View {
            zoom,
            offset: Point {
                x: shift(anchor.x, before.left, after.width - a.width),
                y: shift(anchor.y, before.top, after.height - a.height),
            },
        }
    }

    pub fn frame(&self) -> Frame {
        let displayed = match self.peek.or(self.pending) {
            Some(point) if self.known => self.zoom_at(None, point),
            // A cold or slow volume can delay metadata. Never wait for it to acknowledge Z.
            Some(point) => self.zoom_at(Some((self.zoom() * 2.).min(16.)), point),
            None => self.view,
        };
        self.bounds(displayed)
    }

    pub fn apply(&mut self, input: Input) {
        match input {
            Input::Resize { area } if area.valid() => self.area = area,
            Input::Fit => {
                self.peek = None;
                self.pending = None;
                self.view = View::default();
            }
            Input::Actual { point } => {
                self.peek = None;
                if self.known {
                    self.view = self.zoom_at(None, point)
                } else {
                    self.pending = Some(point)
                }
            }
            Input::Peek { on, point } => {
                self.peek = (on && self.view.zoom.is_some()).then_some(point)
            }
            Input::Scale { factor, point }
                if self.peek.is_none() && factor.is_finite() && factor > 0. =>
            {
                self.pending = None;
                let zoom = self.zoom();
                let next = (zoom * factor).clamp(zoom.min(1.), zoom.max(16.));
                self.view = self.zoom_at(Some(next), point);
            }
            Input::Pan { x, y } if self.peek.is_none() => {
                let frame = self.frame();
                let shift = |offset, delta, d| bounded(bounded(offset, d) + delta, d);
                self.view.offset = Point {
                    x: shift(self.view.offset.x, x, frame.width - self.area.width),
                    y: shift(self.view.offset.y, y, frame.height - self.area.height),
                };
            }
            _ => {}
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    fn photo() -> Viewport {
        let mut view = Viewport::new(
            Area {
                width: 900.,
                height: 600.,
                density: 2.,
                window_width: 900.,
                window_height: 600.,
                ..Area::default()
            },
            [2048, 1536],
        );
        view.dimensions([4000, 3000]);
        view
    }

    #[test]
    fn physical_pixels_and_temporary_zoom() {
        let mut v = photo();
        let fit = Frame {
            left: 50.,
            top: 0.,
            width: 800.,
            height: 600.,
        };
        assert_eq!(v.frame(), fit);
        let point = Some(Point { x: 601., y: 400. });
        v.apply(Input::Peek { on: true, point });
        let actual = Frame {
            left: -776.5,
            top: -600.,
            width: 2000.,
            height: 1500.,
        };
        assert_eq!(v.frame(), actual);
        v.apply(Input::Peek {
            on: false,
            point: None,
        });
        assert_eq!(v.frame(), fit);
        v.apply(Input::Actual { point });
        assert_eq!(v.frame(), actual);
        v.apply(Input::Resize {
            area: Area {
                density: 1.25,
                ..v.area
            },
        });
        assert_eq!(v.frame().width, 3200.);
        assert_eq!((v.frame().left * 1.25).fract(), 0.);
    }

    #[test]
    fn pointer_anchor_and_edges() {
        let mut v = photo();
        v.apply(Input::Scale {
            factor: 2.,
            point: Some(Point { x: 600., y: 400. }),
        });
        assert_eq!(
            v.frame(),
            Frame {
                left: -500.,
                top: -400.,
                width: 1600.,
                height: 1200.
            }
        );
        v.apply(Input::Pan {
            x: 2000.,
            y: -2000.,
        });
        assert_eq!(
            v.frame(),
            Frame {
                left: 0.,
                top: -600.,
                width: 1600.,
                height: 1200.
            }
        );
        v.apply(Input::Fit);
        assert_eq!(v.frame(), photo().frame());
        v.dimensions([501, 301]);
        v.apply(Input::Actual { point: None });
        v.apply(Input::Pan { x: 30., y: -40. });
        assert_eq!(
            v.frame(),
            Frame {
                left: 325.,
                top: 225.,
                width: 250.5,
                height: 150.5
            }
        );
    }

    #[test]
    fn fractional_dpi_includes_the_stage_origin() {
        let mut v = photo();
        v.apply(Input::Resize {
            area: Area {
                x: 94.,
                y: 58.,
                density: 1.25,
                ..v.area
            },
        });
        v.apply(Input::Actual { point: None });
        let frame = v.frame();
        for coordinate in [frame.left + 94., frame.top + 58.] {
            assert!((coordinate * 1.25).fract().abs() < 1e-8);
        }
    }

    #[test]
    fn zoom_and_release_before_dimensions_arrive() {
        let mut v = Viewport::new(photo().area, [2048, 1536]);
        let fit = v.frame();
        v.apply(Input::Peek {
            on: true,
            point: None,
        });
        assert!(v.frame().width > fit.width);
        v.apply(Input::Peek {
            on: false,
            point: None,
        });
        assert_eq!(v.frame(), fit);
        v.apply(Input::Actual { point: None });
        assert!(v.frame().width > fit.width);
        v.apply(Input::Fit);
        v.dimensions([4000, 3000]);
        assert_eq!(v.frame(), fit);
    }

    #[test]
    fn arriving_dimensions_preserve_interactions() {
        let mut v = Viewport::new(photo().area, [2048, 1536]);
        v.apply(Input::Actual {
            point: Some(Point { x: 601., y: 400. }),
        });
        v.dimensions([4000, 3000]);
        assert_eq!(v.frame().left, -776.5);
        v.apply(Input::Fit);
        v.apply(Input::Scale {
            factor: 2.,
            point: None,
        });
        v.apply(Input::Pan { x: -42., y: 31. });
        let frame = v.frame();
        v.dimensions([4000, 3000]);
        assert_eq!(frame, v.frame());
    }
}
