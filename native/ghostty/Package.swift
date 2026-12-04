// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "MoomuxGhostty",
    platforms: [.macOS("27.0")],
    products: [.library(name: "MoomuxGhostty", type: .dynamic, targets: ["MoomuxGhostty"])],
    dependencies: [
        .package(url: "https://github.com/Lakr233/libghostty-spm.git", exact: "2.2.2026100801")
    ],
    targets: [
        .target(name: "CWindowSwipe"),
        .target(name: "MoomuxGhostty", dependencies: [
            "CWindowSwipe",
            .product(name: "GhosttyTerminal", package: "libghostty-spm")
        ], swiftSettings: [.swiftLanguageMode(.v5)]),
        .testTarget(name: "MoomuxGhosttyTests", dependencies: ["MoomuxGhostty"])
    ]
)
