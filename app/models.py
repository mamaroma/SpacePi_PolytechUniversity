from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Optional

from sqlmodel import SQLModel, Field


class TelemetryPacket(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)

    channel: str = Field(index=True)
    message_id: int = Field(index=True)
    satellite: str = Field(index=True)

    # время сообщения (UTC) из Telegram
    ts_utc: datetime = Field(index=True)

    # сырой текст сообщения (чтобы можно было перепарсить позже)
    raw_text: str

    # основные “поля” под графики (nullable)
    tle_lat: Optional[float] = None
    tle_lon: Optional[float] = None

    temp_c: Optional[float] = None
    temp_min_c: Optional[float] = None
    temp_max_c: Optional[float] = None

    vbus_mv: Optional[int] = None
    ibus_ma: Optional[int] = None

    # --- extra TinyGS-like fields (nullable) ---
    # Battery capacity shown as a percentage (if present in the source message)
    battery_capacity_pct: Optional[float] = None

    # Solar panel voltage in mV (if present in the source message)
    solar_voltage_mv: Optional[int] = None

    solar_total_mw: Optional[int] = None

    rssi_dbm: Optional[int] = None
    snr_db: Optional[int] = None

    uptime_sec: Optional[int] = None
    reset_count: Optional[int] = None


class NewsItem(SQLModel, table=True):
    id: str = Field(primary_key=True)
    title: str
    description: str
    content: str = ""
    image_url: Optional[str] = None   # legacy single image (kept for migration)
    images_json: Optional[str] = None  # JSON array of image URLs
    tags_json: Optional[str] = None    # JSON array of tag strings
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    views: int = Field(default=0)


class NewsSeedState(SQLModel, table=True):
    """Отслеживает, какая ревизия seed-текста уже применена к новости в БД."""
    news_id: str = Field(primary_key=True)
    text_revision: int = Field(default=0)


class ContentMigration(SQLModel, table=True):
    name: str = Field(primary_key=True)


class ArtekRegistration(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    full_name: str
    birth_date: date
    school: str
    country: str
    email: str = Field(index=True)
    consent_personal_data: bool = Field(default=False)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), index=True)


class ArtekChallengeSession(SQLModel, table=True):
    id: str = Field(primary_key=True)
    level: int = Field(index=True)
    email: Optional[str] = Field(default=None, index=True)
    seed: int
    input_json: str
    reference_enc: str
    packet_count: int = 0
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), index=True)


class ArtekChallengeSubmission(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    session_id: str = Field(foreign_key="artekchallengesession.id", index=True)
    email: Optional[str] = Field(default=None, index=True)
    answer_json: str
    score_core: float = 0.0
    score_bonus: float = 0.0
    score_total: float = 0.0
    matched: int = 0
    reference_rows: int = 0
    participant_rows: int = 0
    details_json: str = "{}"
    used_custom_decoder: bool = False
    has_map_visualization: bool = False
    submitted_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), index=True)
