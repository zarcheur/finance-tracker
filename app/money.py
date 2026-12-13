from decimal import Decimal, ROUND_HALF_UP, localcontext

MAX_CENTAVOS = 1_000_000_000


def to_centavos(pesos: str) -> int:
    """Convert a numeric peso string without passing through a float."""
    with localcontext() as ctx:
        ctx.prec = len(pesos) + 8
        value = Decimal(pesos) * 100
        return int(value.to_integral_value(rounding=ROUND_HALF_UP))


def to_pesos(centavos: int) -> str:
    whole, fraction = divmod(abs(centavos), 100)
    return f"{'-' if centavos < 0 else ''}{whole}.{fraction:02d}"
