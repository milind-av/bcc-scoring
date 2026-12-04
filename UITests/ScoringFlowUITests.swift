import XCTest

final class ScoringFlowUITests: XCTestCase {
    func sampleApp() -> XCUIApplication {
        let app = XCUIApplication(); app.launchArguments = ["--uitesting-demo"]; app.launch(); return app
    }
    func reveal(_ element: XCUIElement, app: XCUIApplication) {
        for _ in 0..<6 { if element.isHittable { return }; app.swipeUp() }
        XCTAssertTrue(element.isHittable)
    }
    func testScoreBoundaryAndUndoRestoresScore() {
        let app = sampleApp()
        let match = app.staticTexts["Sunday club cricket"].firstMatch
        XCTAssertTrue(match.waitForExistence(timeout: 10)); match.tap()
        let boundary = app.buttons["4 runs"].firstMatch; reveal(boundary, app: app); boundary.tap()
        XCTAssertTrue(app.staticTexts["23/0"].firstMatch.exists)
        let undo = app.buttons["Undo last ball"].firstMatch; reveal(undo, app: app); undo.tap()
        app.buttons["Undo delivery"].tap()
        app.swipeDown()
        app.swipeDown()
        XCTAssertTrue(app.staticTexts["19/0"].firstMatch.waitForExistence(timeout: 5))
        let image = XCTAttachment(screenshot: app.screenshot()); image.name = "Native scoring controls"; image.lifetime = .keepAlways; add(image)
    }
    func testFieldingEntryAndRetirementControlsAreAvailable() {
        let app = sampleApp(); app.staticTexts["Sunday club cricket"].firstMatch.tap()
        let more = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Fielding' AND label CONTAINS 'More'")).firstMatch
        reveal(more, app: app); more.tap()
        XCTAssertTrue(app.switches["Record fielding action"].waitForExistence(timeout: 5))
        app.switches["Record fielding action"].switches.firstMatch.tap()
        XCTAssertEqual(app.switches["Record fielding action"].value as? String, "1")
        app.swipeUp()
        XCTAssertTrue(app.descendants(matching: .any)["fieldingActionPicker"].waitForExistence(timeout: 5))
        app.buttons["Cancel"].tap()
        let action = app.buttons["Match actions"].firstMatch; XCTAssertTrue(action.exists); action.tap()
        XCTAssertTrue(app.staticTexts["Retire a batter"].exists || app.staticTexts["RETIRE A BATTER"].exists)
        XCTAssertTrue(app.switches["Retired hurt (may return)"].exists)
        XCTAssertTrue(app.buttons["Change keeper"].exists)
    }
    func testNewPlayerShowsThreeInitialRatings() {
        let app = XCUIApplication(); app.launchArguments = ["--uitesting-empty"]; app.launch()
        app.tabBars.buttons["Players"].tap(); app.buttons["Add player"].tap()
        let field = app.textFields["Full name"]; XCTAssertTrue(field.waitForExistence(timeout: 5)); field.tap(); field.typeText("New BCC Player")
        app.buttons["Save"].tap(); app.staticTexts["New BCC Player"].tap()
        XCTAssertEqual(app.staticTexts.matching(identifier: "50.0").count, 4)
        XCTAssertTrue(app.staticTexts["0 completed matches · Starts at 50 / 50 / 50"].exists)
    }
}
