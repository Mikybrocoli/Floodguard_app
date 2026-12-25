"""Telegram and Zalo Bot package for BaHa-FloodGuard."""

from app.bot.telegram_service import TelegramBotService
from app.bot.zalo_service import ZaloBotService

telegram_bot = TelegramBotService()
zalo_bot = ZaloBotService()

__all__ = ["TelegramBotService", "ZaloBotService", "telegram_bot", "zalo_bot"]
