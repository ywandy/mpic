// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "mpic",
    platforms: [.macOS(.v14)],
    products: [.library(name: "MPicCore", targets: ["MPicCore"])],
    targets: [
        .target(name: "MPicCore"),
        .testTarget(name: "MPicCoreTests", dependencies: ["MPicCore"])
    ]
)

#if os(macOS)
package.products.append(.executable(name: "mpic", targets: ["MPicMac"]))
package.targets += [
    .executableTarget(name: "MPicMac", dependencies: ["MPicCore"], linkerSettings: [.linkedFramework("AVKit")]),
    .testTarget(name: "MPicMacTests", dependencies: ["MPicMac"])
]
#endif
