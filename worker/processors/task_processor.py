def process_task(operation: str, input_text: str) -> str:
    if operation == "uppercase":
        return input_text.upper()
    elif operation == "lowercase":
        return input_text.lower()
    elif operation == "reverse":
        return input_text[::-1]
    elif operation == "word_count":
        return str(len(input_text.split()))
    else:
        raise ValueError(f"Unknown operation: {operation}")
