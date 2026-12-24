"""Telegram Bot package for BaHa-FloodGuard."""

from app.bot.telegram_service import TelegramBotService

telegram_bot = TelegramBotService()

__all__ = ["TelegramBotService", "telegram_bot"]
