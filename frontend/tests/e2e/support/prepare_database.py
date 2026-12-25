from sqlalchemy import create_engine

from pdcdemscheckin.models import Base
from pdcdemscheckin.settings import get_settings


def main() -> None:
    settings = get_settings()
    engine = create_engine(settings.sync_database_url)
    Base.metadata.create_all(engine)
    engine.dispose()


if __name__ == "__main__":
    main()
