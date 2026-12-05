package ch.hackapertus.insurance;

import java.util.regex.Pattern;

final class IdentifierRedactor {
    private static final String NUMBER_LABEL =
            "policennummer|versichertennummer|versicherten-nr\\.?|ahv[- ]?nummer"
                    + "|insurance number|policy number|numéro d['’ ]assuré(?:e)?|numero d['’ ]assicurato";
    private static final String NAME_LABEL = "versicherte person|insured person|policyholder";
    private static final String REDACTED = "[redacted]";

    private static final Pattern IDENTIFIER = Pattern.compile("""
            [\\w.+-]+ @ [\\w.-]+ \\. [a-z]{2,}
            |
            (?<![\\d.,'’])
            (?:
                (?:\\d(?![.,]\\d)[\\x20-]?){7,}\\d
                | \\d{3}(?:\\.\\d{3}){2,}
                | \\d{3}\\.\\d{4}\\.\\d{4}\\.\\d{2}
            )
            (?![\\d.,'’])
            """, Pattern.COMMENTS | Pattern.CASE_INSENSITIVE);
    private static final Pattern LABELED_NUMBER = Pattern.compile(
            "(?iu)\\b(?:" + NUMBER_LABEL + ")(?:\\h*[:=#]\\h*|\\h+(?:(?:is|ist|est|è)\\h+)?)"
                    + "(?=[\\p{Alnum}-]*\\d)[\\p{Alnum}-]+");
    private static final Pattern IDENTITY_FIELD = Pattern.compile(
            "(?imu)^\\h*(?:" + NUMBER_LABEL + "|" + NAME_LABEL
                    + "|wohnort|geburtsdatum|date of birth)\\b[^\\r\\n]*");
    private static final Pattern NAME_FIELD = Pattern.compile(
            "(?imu)^\\h*(?:" + NAME_LABEL + ")\\h*:\\h*(\\S[^\\r\\n]*)");

    private IdentifierRedactor() {}

    static boolean containsIdentifier(String text) {
        return IDENTIFIER.matcher(text).find() || containsLabeledNumber(text);
    }

    static boolean containsLabeledNumber(String text) {
        return LABELED_NUMBER.matcher(text).find();
    }

    static String redact(String text) {
        var names = NAME_FIELD.matcher(text).results()
                .map(match -> match.group(1).strip())
                .distinct()
                .toList();
        String cleaned = IDENTITY_FIELD.matcher(text).replaceAll(REDACTED);
        for (String name : names) {
            cleaned = cleaned.replace(name, REDACTED);
        }
        cleaned = IDENTIFIER.matcher(cleaned).replaceAll(REDACTED);
        return LABELED_NUMBER.matcher(cleaned).replaceAll(REDACTED);
    }
}
