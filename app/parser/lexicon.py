KEYWORDS = {
    "food": (
        "food", "lunch", "dinner", "breakfast", "merienda", "snack", "meal", "coffee",
        "milk tea", "milktea", "drink", "rice", "ulam", "kain", "pagkain", "grocery",
        "canteen", "cafe", "restaurant", "jollibee", "mcdo", "mcdonalds", "kfc",
        "chowking", "starbucks", "mang inasal", "pizza", "burger", "takeout",
        "foodpanda",
    ),
    "transportation": (
        "fare", "pamasahe", "jeep", "jeepney", "bus", "tricycle", "tric", "trike",
        "grab", "angkas", "taxi", "train", "lrt", "mrt", "p2p", "ride", "transpo",
        "commute", "parking", "toll", "gas", "gasoline", "fuel", "beep",
    ),
    "bills": (
        "bill", "electric", "electricity", "meralco", "wifi", "internet", "rent", "load",
        "subscription", "insurance", "globe", "smart", "pldt", "converge", "maynilad",
    ),
    "shopping": (
        "shop", "shopping", "mall", "store", "online", "shopee", "lazada", "clothes",
        "shirt", "pants", "shoes", "bag", "gadget",
    ),
    "education": (
        "tuition", "notebook", "pen", "pencil", "book", "textbook", "supplies",
        "printing", "print", "xerox", "photocopy", "thesis", "uniform", "bond paper",
    ),
    "health": (
        "medicine", "meds", "vitamins", "doctor", "clinic", "hospital", "checkup",
        "dental", "dentist", "pharmacy", "mercury", "lab",
    ),
    "entertainment": (
        "movie", "cinema", "game", "steam", "netflix", "spotify", "concert", "outing",
        "hangout", "karaoke",
    ),
    "allowance": (
        "allowance", "baon", "parent", "parents", "mom", "mama", "mommy", "dad", "papa",
        "daddy", "family",
    ),
    "salary": (
        "salary", "sahod", "sweldo", "wage", "paycheck", "payroll", "payday",
        "freelance", "commission", "bonus", "side hustle", "honorarium", "stipend",
        "scholarship",
    ),
    "gift": (
        "gift", "regalo", "aguinaldo", "birthday", "christmas", "ninong", "ninang",
        "tita", "tito", "lola", "lolo", "pamasko",
    ),
}

SOURCES = """
mom mama mommy dad papa daddy parents parent family tita tito lola lolo friend boss
client company scholarship ate kuya
""".split()

INCOME = {
    3: """
    received receive earned earn income refund refunded bonus sold sell salary wage paycheck
    payday sahod sweldo natanggap tinanggap kinita nakuha binigyan
    """.split() + ["paid me", "gave me", "gave us", "sent me", "cash in"],
    2: ["from " + source for source in SOURCES],
    1: ["got", "get", "gets"],
}
EXPENSE = {
    3: """
    spent spend bought buy purchased purchase bumili binili nagastos gastos donated treated
    """.split() + ["paid for", "paid to", "paid the"],
    2: ["paid", "pay", "pays", "nagbayad", "bayad"],
}

UNITS = """
pc pcs piece pieces item items x kg kilo kilos g l liter liters hr hrs hour hours min mins
minute minutes day days week weeks percent
""".split()
PREPOSITIONS = "for of worth cost costs costing at ng na".split() + ["amounting to", "totaling"]
SMALL = """
one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen
sixteen seventeen eighteen nineteen
""".split()
TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split()
NUMBERS = {word: i for i, word in enumerate(SMALL, 1)}
NUMBERS.update({word: i * 10 for i, word in enumerate(TENS, 2)})
RELATIVE = {
    "day before yesterday": 2, "kamakalawa": 2, "yesterday": 1, "kahapon": 1,
    "today": 0, "ngayon": 0, "kanina": 0, "tomorrow": -1, "bukas": -1, "next": -1,
}
WEEKDAYS = "monday tuesday wednesday thursday friday saturday sunday".split()
MONTHS = "january february march april may june july august september october november december".split()
