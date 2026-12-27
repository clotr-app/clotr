package app.clotr.jetbrains.openfiles

// A small Python program to repeat into a long file, for the tests that need a check to take a while.
internal val SAMPLE_BOT = """
    # Fetches today's forecast and prints a short summary.
    from weather_bot import settings


    def summary(day):
        high = round(day["high"])
        low = round(day["low"])
        return f"{settings.CITY}: {day['sky']}, {low} to {high} degrees"


    def main():
        day = {"sky": "light rain", "high": 19.4, "low": 12.8}
        print(summary(day))


    if __name__ == "__main__":
        main()

    # Reads the weather bot's settings from config/settings.yaml.
    from pathlib import Path

    CONFIG = Path(__file__).parent.parent / "config" / "settings.yaml"
    CITY = "Lisbon"

""".trimIndent()
