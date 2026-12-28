struct Vertex {
    @builtin(position) pos: vec4f,
    @location(0) uv: vec2f,
}

@group(0) @binding(0) var photo: texture_2d<f32>;
@group(0) @binding(1) var linear_sampler: sampler;

@vertex fn vertex(@builtin(vertex_index) i: u32,
                  @location(0) rect: vec4f, @location(1) uv: vec4f) -> Vertex {
    let corners = array(vec2f(0,0),vec2f(1,0),vec2f(0,1),vec2f(1,1));
    let corner = corners[i];
    let position = mix(rect.xy, rect.zw, corner);
    return Vertex(vec4f(position * vec2f(2,-2) + vec2f(-1,1), 0, 1), mix(uv.xy, uv.zw, corner));
}

@fragment fn fragment(v: Vertex) -> @location(0) vec4f {
    // One bilinear sample covers two source pixels on each axis. Spread the
    // samples over the screen pixel when a photograph is strongly minified.
    let pixel = abs(fwidth(v.uv));
    let size = vec2f(textureDimensions(photo));
    let footprint = min(pixel, 16.0 / size);
    let count = vec2i(clamp(ceil(footprint * size * 0.5 - 0.001), vec2f(1), vec2f(8)));
    var color = vec4f(0.0);
    for (var y = 0; y < count.y; y++) {
        for (var x = 0; x < count.x; x++) {
            let offset = (vec2f(f32(x), f32(y)) + 0.5) / vec2f(count) - 0.5;
            color += textureSampleLevel(photo, linear_sampler, v.uv + offset * footprint, 0.0);
        }
    }
    return color / f32(count.x * count.y);
}
