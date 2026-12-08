// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "TopoComputerUseMacOS",
    platforms: [
        // Keep equal to MACOS_DEPLOYMENT_TARGET, the helper's LSMinimumSystemVersion (#20418).
        .macOS("13.4")
    ],
    products: [
        .library(
            name: "TopoComputerUseMacOSCore",
            targets: ["TopoComputerUseMacOSCore"]
        ),
        .executable(
            name: "topo-computer-use-macos",
            targets: ["TopoComputerUseMacOS"]
        )
    ],
    targets: [
        .target(
            name: "TopoComputerUseMacOSCore",
            path: "Sources/TopoComputerUseMacOSCore"
        ),
        .executableTarget(
            name: "TopoComputerUseMacOS",
            dependencies: ["TopoComputerUseMacOSCore"],
            path: "Sources/TopoComputerUseMacOS"
        ),
        .testTarget(
            name: "TopoComputerUseMacOSTests",
            dependencies: ["TopoComputerUseMacOSCore"],
            path: "Tests/TopoComputerUseMacOSTests"
        )
    ]
)
