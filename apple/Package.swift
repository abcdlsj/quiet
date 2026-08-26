// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "QuietApple",
    platforms: [
        .iOS(.v17),
        .macOS(.v14)
    ],
    products: [
        .library(name: "QuietShared", targets: ["QuietShared"]),
        .library(name: "QuietUI", targets: ["QuietUI"]),
        .executable(name: "QuietMac", targets: ["QuietMac"])
    ],
    targets: [
        .target(name: "QuietShared"),
        .target(
            name: "QuietUI",
            dependencies: ["QuietShared"],
            resources: [.copy("Resources/QuietEditor")]
        ),
        .executableTarget(name: "QuietMac", dependencies: ["QuietUI"]),
        .testTarget(name: "QuietSharedTests", dependencies: ["QuietShared", "QuietUI"])
    ]
)
